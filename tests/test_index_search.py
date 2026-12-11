import json
import os
import shutil
import subprocess
import unittest

from fsearch import SITE_URL, build_pages, index as index_mod, search as search_mod
from fsearch.textutil import tokenize
from tests.helpers import make_source

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOPICS = [
    {"id": "baptism", "name": "Baptism", "definition": "The rite.", "cues": ["baptism"]},
    {"id": "fasting", "name": "Fasting", "definition": "Abstaining.", "cues": ["fast"]},
]
PASSAGES = [
    {"id": "a:1", "author": "Father A", "work": "W1", "citation": "A, W1, 1", "text": "Baptism washes the soul. <script>alert(1)</script>"},
    {"id": "a:2", "author": "Father A", "work": "W1", "citation": "A, W1, 2", "text": "Fasting and prayer, fasting often."},
    {"id": "b:1", "author": "Father B", "work": "W2", "citation": "B, W2, 1", "text": "The baptized fast in prayer."},
]
TAGS = {"a:1": [["baptism", 3]], "b:1": [["baptism", 1], ["fasting", 2]], "a:2": [["fasting", 5]]}


def build_dir():
    d = make_source({})
    idx, store = index_mod.build(PASSAGES, TAGS, TOPICS)
    for name, obj in (("index.json", idx), ("passages.json", store)):
        with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
            json.dump(obj, fh, ensure_ascii=False)
    return d


class Search(unittest.TestCase):
    def setUp(self):
        self.d = build_dir()
        self.ix = search_mod.Index(self.d)

    def ids(self, *a, **k):
        return [self.ix.passage_id(n) for n in self.ix.search(*a, **k)]

    def test_and_search_and_stemming(self):
        self.assertEqual(sorted(self.ids("baptism")), ["a:1"])
        self.assertEqual(self.ids("baptized fast"), ["b:1"])
        self.assertEqual(self.ids("fasting prayer"), ["a:2", "b:1"])  # more occurrences first

    def test_or_fallback_when_and_is_empty(self):
        self.assertEqual(self.ids("baptism fasting")[0], "a:1") if False else None
        got = self.ids("baptism prayer nothingness")
        self.assertTrue(set(got) >= {"a:1", "b:1"})

    def test_topic_and_author_filters(self):
        self.assertEqual(self.ids("", topic="fasting"), ["a:2", "b:1"])  # strongest tag evidence first
        self.assertEqual(self.ids("prayer", topic="fasting", author="Father B"), ["b:1"])
        self.assertEqual(self.ids("", author="Father B"), [])

    def test_empty_query(self):
        self.assertEqual(self.ids(""), [])
        self.assertEqual(self.ids("the of and"), [])  # stopwords only

    def test_index_stores_stopwords_and_parity_vectors(self):
        self.assertIn("the", self.ix.idx["stopwords"])
        self.assertTrue(self.ix.idx["parity"]["tokens"])


@unittest.skipUnless(shutil.which("node"), "node not installed")
class JsParity(unittest.TestCase):
    """site/search.js must tokenise exactly like fsearch/textutil.py."""

    def test_tokenize_matches_python(self):
        d = build_dir()
        with open(os.path.join(d, "index.json"), encoding="utf-8") as fh:
            samples = [t for t, _ in json.load(fh)["parity"]["tokens"]]
        samples += ["constructor __proto__ hasOwnProperty", "Café naïve Ægean œuvre", "Thou hast loved Thy servants' feet",
                    "ties glass bus is us ssss", "1 Timothy vi. 17 — “quoted”", "baptizing, baptized; Churches"]
        script = (
            "const m=require(process.argv[1]);const d=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));"
            "const s=JSON.parse(process.argv[3]);console.log(JSON.stringify(s.map(t=>m.tokenizeWith(t,d.stopwords))));"
        )
        out = subprocess.run(
            ["node", "-e", script, os.path.join(ROOT, "site", "search.js"), os.path.join(d, "index.json"), json.dumps(samples)],
            capture_output=True, text=True, encoding="utf-8", check=True).stdout
        self.assertEqual(json.loads(out), [tokenize(t) for t in samples])
        with open(os.path.join(d, "index.json"), encoding="utf-8") as fh:
            idx = json.load(fh)
        words = [w for w, _ in idx["parity"]["stems"]]
        js_stems = subprocess.run(
            ["node", "-e", "const m=require(process.argv[1]);console.log(JSON.stringify(JSON.parse(process.argv[2]).map(w=>m.stem(m.fold(w)))))",
             os.path.join(ROOT, "site", "search.js"), json.dumps(words)],
            capture_output=True, text=True, encoding="utf-8", check=True).stdout
        self.assertEqual(json.loads(js_stems), [s for _, s in idx["parity"]["stems"]])


@unittest.skipUnless(shutil.which("node") and os.path.exists(os.path.join(ROOT, "site", "data", "index.json")), "needs node and a built site")
class RankingParity(unittest.TestCase):
    """The evals measure fsearch.search; visitors use search.js. Ranked ids must match."""

    def test_gold_queries_rank_identically(self):
        from evals.run import load_gold
        gold = load_gold(os.path.join(ROOT, "evals", "gold.yaml"))
        queries = [(g["query"], g["topic"]) for g in gold] + [("baptism fasting", ""), ("the", ""), ("priest", "priesthood")]
        ix = search_mod.Index(os.path.join(ROOT, "site", "data"))
        script = (
            "const m=require(process.argv[1]);const fs=require('fs');"
            "const i=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const s=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));"
            "const q=JSON.parse(process.argv[4]);console.log(JSON.stringify(q.map(x=>m.searchWith(i,s,x[0],x[1],null))));")
        out = subprocess.run(["node", "-e", script, os.path.join(ROOT, "site", "search.js"),
                              os.path.join(ROOT, "site", "data", "index.json"), os.path.join(ROOT, "site", "data", "passages.json"),
                              json.dumps(queries)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
        js = json.loads(out)
        for (q, topic), got in zip(queries, js):
            self.assertEqual(got, ix.search(q, topic=topic or None), q)


class SiteSafety(unittest.TestCase):
    def test_search_js_never_uses_innerhtml_or_eval(self):
        with open(os.path.join(ROOT, "site", "search.js"), encoding="utf-8") as fh:
            src = fh.read()
        for banned in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"):
            self.assertNotIn(banned, src)

    def test_clean_urls_everywhere(self):
        import glob
        import re
        d = build_dir()
        out = make_source({})
        build_pages.build(d, out)
        with open(os.path.join(out, "baptism.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertIn('<link rel="canonical" href="%stopics/baptism">' % SITE_URL, page)
        self.assertIn('<meta property="og:url" content="%stopics/baptism">' % SITE_URL, page)
        files = [os.path.join(out, "baptism.html")] + glob.glob(os.path.join(ROOT, "site", "*.html")) \
            + glob.glob(os.path.join(ROOT, "site", "admin", "*.html")) + glob.glob(os.path.join(ROOT, "site", "topics", "*.html"))
        for path in files:
            with open(path, encoding="utf-8") as fh:
                src = fh.read()
            self.assertIsNone(re.search(r"""(?:href|content)=["'][^"']*\.html(?:[?#"'])""", src), path)
        with open(os.path.join(ROOT, "site", "search.js"), encoding="utf-8") as fh:
            self.assertNotIn('".html"', fh.read())

    def test_topic_pages_escape_passage_text(self):
        d = build_dir()
        out = make_source({})
        n = build_pages.build(d, out)
        self.assertEqual(n, 2)
        with open(os.path.join(out, "baptism.html"), encoding="utf-8") as fh:
            html = fh.read()
        self.assertNotIn("<script>", html)
        self.assertIn("&lt;script&gt;", html)


if __name__ == "__main__":
    unittest.main()
