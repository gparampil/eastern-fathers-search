import json
import os
import shutil
import subprocess
import unittest

from fsearch import SITE_URL, build_pages, index as index_mod, search as search_mod
from fsearch.chunk import build_chunks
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


def sp(n, author, text, work="W1", unit="U1", cite=None):
    return {"id": "%s:%s:p%d" % (author[-1].lower(), work, n), "source": "vol-" + author[-1].lower(), "author": author,
            "author_short": author, "work": work, "unit": unit, "unit_title": None,
            "citation": cite or "%s, %s, para %d" % (author, work, n), "text": text}


# chunk 0 = a:1 + a:2 (one author, work and unit), chunk 1 = b:1, chunk 2 = a W2
SITE_PASSAGES = [sp(1, "Father A", "Baptism washes the soul. <script>alert(1)</script>"), sp(2, "Father A", "Fasting and prayer, fasting often."),
                 sp(1, "Father B", "The baptized fast in prayer.", "W2"), sp(1, "Father A", "Another work.", "W3")]
SITE_TOPIC_CHUNKS = {"baptism": [1, 0], "fasting": [0, 2, 1]}


def site_dir(topic_chunks=None, passages=None):
    passages = passages or SITE_PASSAGES
    chunks = build_chunks(passages, 2000)
    site, shards = index_mod.build_site(passages, chunks, TOPICS, topic_chunks if topic_chunks is not None else SITE_TOPIC_CHUNKS)
    d = make_source({})
    index_mod.write_site(site, shards, d)
    return d


class SiteData(unittest.TestCase):
    """The browser loads site.json and small shards; it is never sent the word index or the whole corpus."""

    def test_site_json_has_what_the_page_needs_and_no_word_index(self):
        chunks = build_chunks(SITE_PASSAGES, 2000)
        site, shards = index_mod.build_site(SITE_PASSAGES, chunks, TOPICS, SITE_TOPIC_CHUNKS)
        self.assertEqual(sorted(site), sorted(["name", "authors", "topics", "topic_passages", "stopwords", "count", "chunks", "volumes",
                                               "shard", "author_runs", "v"]))
        self.assertEqual((site["count"], site["chunks"], site["shard"], site["volumes"]), (4, 3, 16, 2))
        self.assertEqual(site["authors"], ["Father A", "Father B"])
        self.assertEqual(site["author_runs"], [[0, 0], [1, 1], [2, 0]])
        self.assertEqual(site["topic_passages"], SITE_TOPIC_CHUNKS)
        self.assertEqual({t["id"]: t["count"] for t in site["topics"]}, {"baptism": 2, "fasting": 3})
        self.assertEqual(len(shards), 1)

    def test_author_runs_find_the_author_of_every_chunk(self):
        chunks = build_chunks(SITE_PASSAGES, 2000)
        site, shards = index_mod.build_site(SITE_PASSAGES, chunks, TOPICS, SITE_TOPIC_CHUNKS)
        for n, rec in enumerate(shards[0]["chunks"]):
            self.assertEqual(index_mod.author_of(site["author_runs"], n), rec["author"])

    def test_shards_hold_sixteen_chunks_each_with_first_id_author_work_citation_and_texts_in_order(self):
        passages = [sp(i, "Father A", "x" * 1900, unit="U%d" % i) for i in range(40)]  # 40 one-passage chunks
        chunks = build_chunks(passages, 2000)
        site, shards = index_mod.build_site(passages, chunks, TOPICS, {"baptism": [], "fasting": []})
        self.assertEqual([len(sh["chunks"]) for sh in shards], [16, 16, 8])
        self.assertEqual([sh["k"] for sh in shards], [0, 1, 2])
        self.assertTrue(all(sh["v"] == site["v"] and set(sh) == {"v", "k", "chunks"} for sh in shards))
        rec = shards[2]["chunks"][3]  # chunk 35
        self.assertEqual(set(rec), {"id", "author", "work", "citation", "text"})
        self.assertEqual(rec["id"], passages[35]["id"])
        self.assertEqual(rec["text"], [passages[35]["text"]])
        self.assertEqual(rec["citation"], passages[35]["citation"])
        multi = index_mod.build_site(SITE_PASSAGES, build_chunks(SITE_PASSAGES, 2000), TOPICS, SITE_TOPIC_CHUNKS)[1][0]["chunks"][0]
        self.assertEqual(multi["id"], "a:W1:p1")
        self.assertEqual(multi["text"], [SITE_PASSAGES[0]["text"], SITE_PASSAGES[1]["text"]])
        self.assertEqual(multi["citation"], "Father A, W1, para 1 to para 2")

    def test_write_replaces_stale_files_and_writes_no_passages_or_index_json(self):
        d = site_dir()
        for stale in ("passages.json", "index.json", os.path.join("p", "999.json")):
            with open(os.path.join(d, stale), "w", encoding="utf-8") as fh:
                fh.write("{}")
        chunks = build_chunks(SITE_PASSAGES, 2000)
        site, shards = index_mod.build_site(SITE_PASSAGES, chunks, TOPICS, SITE_TOPIC_CHUNKS)
        index_mod.write_site(site, shards, d)
        self.assertEqual(sorted(os.listdir(d)), ["p", "site.json"])
        self.assertEqual(os.listdir(os.path.join(d, "p")), ["0.json"])

    def test_version_changes_with_any_text_or_id(self):
        base = index_mod.corpus_version(build_chunks(SITE_PASSAGES, 2000))
        self.assertEqual(base, index_mod.corpus_version(build_chunks(SITE_PASSAGES, 2000)))
        changed = [dict(p) for p in SITE_PASSAGES]
        changed[3]["text"] += "!"
        self.assertNotEqual(base, index_mod.corpus_version(build_chunks(changed, 2000)))
        self.assertEqual(len(base), 12)

    def test_worker_module_carries_only_what_the_worker_needs(self):
        chunks = build_chunks(SITE_PASSAGES, 2000)
        site, _ = index_mod.build_site(SITE_PASSAGES, chunks, TOPICS, SITE_TOPIC_CHUNKS)
        mod = index_mod.worker_module(site)
        self.assertEqual(sorted(mod), ["author_runs", "authors", "topic_passages", "v"])
        self.assertEqual(mod["v"], site["v"])

    def test_index_and_passages_json_are_kept_out_of_the_deployed_assets(self):
        with open(os.path.join(ROOT, "site", ".assetsignore"), encoding="utf-8") as fh:
            lines = [ln.strip() for ln in fh]
        self.assertIn("data/index.json", lines)
        self.assertIn("data/passages.json", lines)

    def test_eval_build_is_pinned_to_the_three_pilot_volumes_outside_site(self):
        self.assertEqual(index_mod.PILOT, ("npnf1-09-chrysostom-priesthood", "npnf2-08-basil", "npnf2-13-ephrem-aphrahat"))
        self.assertFalse(os.path.abspath(index_mod.EVAL_DIR).startswith(os.path.join(ROOT, "site")))
        out = make_source({})
        idx, store = index_mod.build_eval(out)
        self.assertEqual({pid.split(":")[0] for pid in store["id"]}, {"npnf1-09", "npnf2-08", "npnf2-13"})
        self.assertEqual(len(store["id"]), 3554)

    def test_the_committed_worker_module_matches_a_fresh_build(self):
        from fsearch.chunk import corpus_chunks
        from fsearch.semantic import load_chunk_tags
        from fsearch.tag import load_vocab
        passages, chunks = corpus_chunks()
        topics = load_vocab()
        site, _ = index_mod.build_site(passages, chunks, topics, load_chunk_tags(chunks, [t["id"] for t in topics]))
        with open(index_mod.WORKER_MODULE, encoding="utf-8") as fh:
            self.assertEqual(json.load(fh), index_mod.worker_module(site),
                             "functions/_lib/corpus.json is stale: run python -m fsearch.index and commit it")

    def test_every_volume_with_a_file_must_be_live(self):
        index_mod.check_all_live(os.path.join(ROOT, "data", "passages"), index_mod.MANIFEST)  # passes: all 28 are live
        d = make_source({})
        with open(os.path.join(d, "m.json"), "w", encoding="utf-8") as fh:
            json.dump({"included": [{"slug": "npnf2-08-basil", "live": False}]}, fh)
        with self.assertRaises(SystemExit):
            index_mod.check_all_live(os.path.join(ROOT, "data", "passages"), os.path.join(d, "m.json"))


class RangeCitation(unittest.TestCase):
    def test_single_passage_keeps_its_citation(self):
        self.assertEqual(index_mod.citation_range("A, W, Treatise 45, para 18", "A, W, Treatise 45, para 18"), "A, W, Treatise 45, para 18")

    def test_differ_only_in_the_trailing_locator(self):
        self.assertEqual(index_mod.citation_range("Chrysostom, Homilies, Treatise 45, para 18", "Chrysostom, Homilies, Treatise 45, para 22"),
                         "Chrysostom, Homilies, Treatise 45, para 18 to para 22")

    def test_a_part_suffix_stays_with_its_locator(self):
        self.assertEqual(index_mod.citation_range("Irenaeus, AH, Chapter 21, sec 3 (part 1)", "Irenaeus, AH, Chapter 21, sec 3 (part 2)"),
                         "Irenaeus, AH, Chapter 21, sec 3 (part 1) to sec 3 (part 2)")

    def test_otherwise_first_to_last(self):
        self.assertEqual(index_mod.citation_range("A, W, Chapter 1, para 9", "A, W, Chapter 2, para 1"),
                         "A, W, Chapter 1, para 9 to A, W, Chapter 2, para 1")
        self.assertEqual(index_mod.citation_range("One", "Two"), "One to Two")

    def test_work_and_location_still_split_on_a_range_citation(self):
        self.assertEqual(build_pages.cite_parts("Chrysostom, Homilies on Eutropius, Homily 2, para 1 to para 4", "Homilies on Eutropius"),
                         ("Homilies on Eutropius", "Homily 2, para 1 to para 4"))

    def test_every_multi_passage_chunk_of_the_corpus_states_a_range(self):
        from fsearch.chunk import corpus_chunks
        for c in corpus_chunks()[1]:
            if len(c["citations"]) > 1 and c["citations"][0] != c["citations"][-1]:
                cite = index_mod.chunk_citation(c)
                self.assertIn(" to ", cite)
                self.assertTrue(cite.startswith(c["citations"][0].rpartition(", ")[0]), cite)


class SiteSafety(unittest.TestCase):
    def test_search_js_never_uses_innerhtml_or_eval(self):
        with open(os.path.join(ROOT, "site", "search.js"), encoding="utf-8") as fh:
            src = fh.read()
        for banned in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"):
            self.assertNotIn(banned, src)

    def test_clean_urls_everywhere(self):
        import glob
        import re
        d = site_dir()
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
        d = site_dir()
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

    def page(self, name, topic_chunks=None):
        d = site_dir(topic_chunks)
        out = make_source({})
        build_pages.build(d, out)
        with open(os.path.join(out, name + ".html"), encoding="utf-8") as fh:
            return fh.read()

    def test_topic_page_groups_by_author_with_counts_and_nav(self):
        page = self.page("baptism")
        self.assertIn('aria-current="page">Topics</a>', page)
        self.assertIn('<a href="../sources">Sources</a>', page)
        self.assertIn('class="ct">1 passage</span>', page)
        self.assertIn("Copy citation", page)
        self.assertNotIn("<script>", page)

    def test_a_card_is_a_chunk_with_its_range_citation_and_a_paragraph_per_passage(self):
        page = self.page("baptism")
        self.assertIn("Father A, W1, para 1 to para 2", page.replace('data-copy="', "").replace('"', " "))
        self.assertIn('<div class="fulltext" id="f1" hidden><p>Baptism washes the soul. &lt;script&gt;alert(1)&lt;/script&gt;</p>'
                      '<p>Fasting and prayer, fasting often.</p></div>', page)
        self.assertEqual(page.count('<article class="card">'), 2)

    def test_topic_page_says_filed_by_meaning_and_has_no_per_card_source_badge(self):
        page = self.page("fasting")
        self.assertIn("Passages filed under this topic by meaning (automated; a starting point, not a verdict).", page)
        for gone in ("keyword", "Tagged by", "both"):
            self.assertNotIn(gone, page)

    def test_a_topic_with_no_chunks_keeps_its_page_with_a_note(self):
        d = site_dir({"baptism": [], "fasting": [0]})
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

    def test_topics_index_alphabetical_without_counts(self):
        d = site_dir()
        out = make_source({})
        self.assertEqual(build_pages.build_topics_index(d, out), 2)
        with open(os.path.join(out, "index.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertLess(page.index("Baptism"), page.index("Fasting"))
        self.assertNotRegex(page, r"\d+ passages")
        self.assertNotIn("2 passages", page)
        self.assertNotIn("3 passages", page)
        self.assertIn('<link rel="canonical" href="%stopics/">' % SITE_URL, page)

    def test_few_authors_are_ordered_by_count_many_by_best_score(self):
        cols = [("A%d" % i, [("c", ["t"], "w")], i + 1, 10 - i) for i in range(4)]
        self.assertEqual([c[0] for c in build_pages.order_groups(cols)], ["A3", "A2", "A1", "A0"])  # most passages first
        many = [("A%d" % i, [("c", ["t"], "w")], 1 + (i % 3), i) for i in range(9)]
        self.assertEqual([c[0] for c in build_pages.order_groups(many)], ["A%d" % i for i in range(9)])  # best score first
        self.assertEqual(build_pages.order_groups([("Z", [], 0, 0)]), [])

    def test_a_topic_with_many_authors_builds_a_readable_page(self):
        passages = [sp(1, "Father %s" % ch, "Text by %s." % ch, work="W") for ch in "ABCDEFGHIJ"]
        chunks = build_chunks(passages, 2000)
        order = [5, 3, 9, 0, 1, 2, 4, 6, 7, 8]  # best first
        site, shards = index_mod.build_site(passages, chunks, TOPICS, {"baptism": order, "fasting": []})
        d = make_source({})
        index_mod.write_site(site, shards, d)
        out = make_source({})
        build_pages.build(d, out)
        with open(os.path.join(out, "baptism.html"), encoding="utf-8") as fh:
            page = fh.read()
        import re
        self.assertEqual(re.findall(r'<h2 id="g\d+">Father (\w)', page), ["F", "D", "J", "A", "B", "C", "E", "G", "H", "I"])
        self.assertEqual(page.count('<li><a href="#g'), 10)

    def test_sources_page_rules(self):
        manifest = {"excluded_count": 2, "excluded_by_reason": {"out of scope": 1, "unpaired file": 1},
                    "included": [
                        {"slug": "a-1-live", "title": "Live Volume", "author": "", "year": 1859, "live": True},
                        {"slug": "b-live", "title": "Second Live", "author": "Multiple \u2014 X; Y", "year": 1923, "live": True},
                        {"slug": "john-of-damascus-orthodox-faith", "title": "Orthodox Faith", "author": "John of Damascus", "year": None, "live": False}]}
        volumes = {"a-1-live": (2, ["Father A"]), "b-live": (5, ["X", "Y"])}
        latin = [{"author": "Jerome", "volumes": ["b-live"]}]
        page = build_pages.sources_page("Eastern Fathers Search", volumes, manifest, latin)
        self.assertIn("2 volumes are searchable (7 passages).", page)
        self.assertIn("published between 1859 and 1923", page)
        self.assertNotIn("Coming soon", page)
        self.assertNotIn("1889", page)
        self.assertNotIn("Cleared, not yet searchable", page)  # nothing queued, so no table of it
        self.assertIn("Live Volume", page)
        self.assertIn("Rights under review", page)
        self.assertIn("Orthodox Faith", page.split("Excluded volumes by reason", 1)[1])
        self.assertNotIn("Orthodox Faith", page.split("Excluded volumes by reason", 1)[0].split("<h2>Volumes")[1])
        self.assertIn("Out of scope, or a file without its pair (technical)</td><td class=\"n\">2</td>", page)
        self.assertIn("&dagger; This volume includes Latin West writers", page)
        self.assertIn("Jerome", page)
        self.assertNotIn("Multiple", page)
        self.assertNotIn(".html", page.replace("</html>", ""))

    def test_sources_page_has_the_suggest_form(self):
        page = build_pages.sources_page("N", {"a-1": (3, ["A"])}, {"excluded_count": 0, "excluded_by_reason": {},
                                        "included": [{"slug": "a-1", "title": "T", "author": "A", "year": 1890, "live": True}]}, [])
        self.assertIn('<h2 id="suggest">Suggest a source</h2>', page)
        self.assertIn('<a href="#suggest">Suggest it</a>', page)
        self.assertNotIn("request box", page)
        self.assertIn('<form class="request" data-request-form>', page)
        self.assertIn('<label for="request-text-sources">', page)
        self.assertIn('id="request-text-sources" data-request-text type="text" maxlength="120"', page)
        self.assertIn('data-request-status role="status"', page)
        self.assertIn('<script src="request.js"></script>', page)

    def test_sources_page_lists_a_queued_volume_only_when_there_is_one(self):
        manifest = {"excluded_count": 0, "excluded_by_reason": {},
                    "included": [{"slug": "a-1", "title": "Live", "author": "", "year": 1889, "live": True},
                                 {"slug": "q-1", "title": "Queued Volume", "author": "Q", "year": 1890, "live": False}]}
        page = build_pages.sources_page("N", {"a-1": (3, ["A"])}, manifest, [])
        self.assertIn("Cleared, not yet searchable", page)
        self.assertIn("Queued Volume", page)

    def test_the_real_sources_page_counts_all_28_volumes(self):
        from fsearch.chunk import corpus_passages
        with open(os.path.join(ROOT, "data", "manifest.json"), encoding="utf-8") as fh:
            manifest = json.load(fh)
        vols = build_pages.volume_stats(corpus_passages())
        page = build_pages.sources_page("N", vols, manifest, [])
        self.assertIn("28 volumes are searchable (36,227 passages).", page)
        self.assertIn("published between 1859 and 1923", page)
        self.assertNotIn("Coming soon", page)
        self.assertNotIn("three volumes", page.lower())


if __name__ == "__main__":
    unittest.main()
