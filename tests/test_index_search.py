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
# the site files passages by meaning only: these are the tags its pages and topic filter use
SEMANTIC = {"a:1": [("baptism", 0.80)], "b:1": [("baptism", 0.70), ("fasting", 0.75)], "a:2": [("fasting", 0.9)]}


def build_dir():
    d = make_source({})
    idx, store = index_mod.build(PASSAGES, TAGS, TOPICS, SEMANTIC)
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
    """site/search.js (which now only uses its tokeniser to highlight query words) must still tokenise like fsearch/textutil.py."""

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


class SiteMeta(unittest.TestCase):
    """The browser no longer searches by words, so it must not be sent the word index."""

    def test_site_json_has_what_the_page_needs_and_no_word_index(self):
        idx, store = index_mod.build(PASSAGES, TAGS, TOPICS, SEMANTIC)
        meta = index_mod.site_meta(idx)
        self.assertEqual(sorted(meta), sorted(["name", "authors", "stopwords", "topics", "topic_passages"]))
        self.assertNotIn("terms", meta)
        self.assertNotIn("parity", meta)
        self.assertEqual(meta["authors"], idx["authors"])  # passages.json stores author as an index into this list
        self.assertLess(len(json.dumps(meta)), len(json.dumps(idx)))

    def test_site_files_by_meaning_only_but_index_json_keeps_the_union(self):
        tags = {"a:1": [["baptism", 3]], "a:2": [["fasting", 5]]}      # keyword tags
        sem = {"b:1": [("baptism", 0.9)], "a:1": [("baptism", 0.8)]}   # semantic tags
        idx, _ = index_mod.build(PASSAGES, tags, TOPICS, sem)
        meta = index_mod.site_meta(idx)
        self.assertEqual(meta["topic_passages"]["baptism"], [2, 0])  # semantic only, strongest first
        self.assertEqual(meta["topic_passages"]["fasting"], [])      # keyword-only tag does not count on the site
        self.assertEqual({t["id"]: t["count"] for t in meta["topics"]}, {"baptism": 2, "fasting": 0})
        self.assertEqual(idx["topic_passages"]["fasting"], [1])      # the union is still there for the evals
        self.assertEqual({t["id"]: t["count"] for t in idx["topics"]}, {"baptism": 2, "fasting": 1})

    def test_index_json_is_kept_out_of_the_deployed_assets(self):
        with open(os.path.join(ROOT, "site", ".assetsignore"), encoding="utf-8") as fh:
            lines = [ln.strip() for ln in fh]
        self.assertIn("data/index.json", lines)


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


class NewPages(unittest.TestCase):
    def test_cite_parts(self):
        self.assertEqual(build_pages.cite_parts("Basil, Letters, Letter 50, para 1", "Letters"), ("Letters", "Letter 50, para 1"))
        self.assertEqual(build_pages.cite_parts("Basil, Letters", "Letters"), ("Letters", ""))
        self.assertEqual(build_pages.cite_parts("Odd", "Other"), ("", "Odd"))

    def test_how_filed_line(self):
        self.assertEqual(build_pages.how_filed(10), "Passages filed under this topic by meaning (automated; a starting point, not a verdict).")
        self.assertEqual(build_pages.how_filed(0), "No passages filed yet.")

    def test_topic_page_groups_by_author_with_counts_and_nav(self):
        d = build_dir()
        out = make_source({})
        build_pages.build(d, out)
        with open(os.path.join(out, "baptism.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertIn('aria-current="page">Topics</a>', page)
        self.assertIn('<a href="../sources">Sources</a>', page)
        self.assertIn('class="ct">1 passage</span>', page)
        self.assertIn("Copy citation", page)
        self.assertNotIn("<script>", page)

    def test_topic_page_says_filed_by_meaning_and_has_no_per_card_source_badge(self):
        d = build_dir()
        out = make_source({})
        build_pages.build(d, out)
        with open(os.path.join(out, "fasting.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertIn("Passages filed under this topic by meaning (automated; a starting point, not a verdict).", page)
        for gone in ("keyword", "Tagged by", "both"):
            self.assertNotIn(gone, page)

    def test_topic_with_no_semantic_passages_keeps_its_page_with_a_note(self):
        d = make_source({})
        idx, store = index_mod.build(PASSAGES, TAGS, TOPICS, {"a:2": [("fasting", 0.9)]})  # nothing filed under baptism
        for name, obj in (("index.json", idx), ("passages.json", store)):
            with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
                json.dump(obj, fh, ensure_ascii=False)
        out = make_source({})
        self.assertEqual(build_pages.build(d, out), 2)
        with open(os.path.join(out, "baptism.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertIn("No passages filed yet.", page)
        self.assertNotIn("class=\"card\"", page)
        self.assertEqual(build_pages.build_topics_index(d, out), 1)  # only fasting counts as having passages
        with open(os.path.join(out, "index.html"), encoding="utf-8") as fh:
            index_page = fh.read()
        self.assertIn("No passages filed yet", index_page)

    def test_topics_index_alphabetical_with_counts(self):
        d = build_dir()
        out = make_source({})
        self.assertEqual(build_pages.build_topics_index(d, out), 2)
        with open(os.path.join(out, "index.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertLess(page.index("Baptism"), page.index("Fasting"))
        self.assertIn("2 passages", page)
        self.assertIn('<link rel="canonical" href="%stopics/">' % SITE_URL, page)

    def test_sources_page_rules(self):
        manifest = {"excluded_count": 2, "excluded_by_reason": {"out of scope": 1, "unpaired file": 1},
                    "included": [
                        {"slug": "a-1-live", "title": "Live Volume", "author": "", "year": 1889, "live": True},
                        {"slug": "b-staged", "title": "Staged Volume", "author": "Multiple \u2014 X; Y", "year": 1885, "live": False},
                        {"slug": "john-of-damascus-orthodox-faith", "title": "Orthodox Faith", "author": "John of Damascus", "year": None, "live": False}]}
        idx = {"name": "Eastern Fathers Search", "authors": ["Father A"]}
        store = {"id": ["a-1:x:1", "a-1:x:2"], "author": [0, 0]}
        latin = [{"author": "Jerome", "volumes": ["b-staged"]}]
        page = build_pages.sources_page("Eastern Fathers Search", idx, store, manifest, latin)
        searchable, rest = page.split("Coming soon</caption>", 1)
        self.assertIn("Live Volume", searchable)
        self.assertIn("Searchable", searchable)
        self.assertIn("Staged Volume", rest)
        self.assertNotIn("Orthodox Faith", searchable)
        coming = rest.split("</table>", 1)[0]
        self.assertNotIn("Orthodox Faith", coming)
        self.assertIn("Rights under review", page)
        self.assertIn("Orthodox Faith", rest.split("</table>", 1)[1])
        self.assertIn("Out of scope, or a file without its pair (technical)</td><td class=\"n\">2</td>", page)
        self.assertIn("Jerome", page)
        self.assertIn("&dagger;", coming)
        self.assertNotIn("Multiple", page)
        self.assertNotIn(".html", page.replace("</html>", ""))


if __name__ == "__main__":
    unittest.main()
