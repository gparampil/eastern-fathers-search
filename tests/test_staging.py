"""Staged corpus: pilot data unchanged, exclusions applied, staged volumes kept off the site."""
import glob
import hashlib
import json
import os
import unittest

from fsearch import index, split, tag
from fsearch.miniyaml import parse_records
from fsearch.profiles import EXCLUDED_AUTHORS, LIVE, PROFILES
from tests.helpers import make_source

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PASSAGES = os.path.join(ROOT, "data", "passages")

# sha256 of the pilot passage files with LF line endings, as committed before staging
PILOT_HASHES = {
    "npnf1-09-chrysostom-priesthood": "a8a1fd8c05daf9a71ed623a476be6a2904fa0c01d8783bdc72a1d39e14c24c2a",
    "npnf2-08-basil": "ceb3e5b80a2510f5291d49675853f6fe61a28713543eebff5cc364014535e404",
    "npnf2-13-ephrem-aphrahat": "c522cd584e8d0579881055500ce93d06b4c93fa16a0d014d75409fcff2443544",
}


def all_rows():
    out = []
    for path in sorted(glob.glob(os.path.join(PASSAGES, "*.jsonl"))):
        with open(path, encoding="utf-8") as fh:
            out.extend(json.loads(line) for line in fh if line.strip())
    return out


class PilotUnchanged(unittest.TestCase):
    def test_pilot_passage_files_are_byte_identical(self):
        for slug, want in PILOT_HASHES.items():
            with open(os.path.join(PASSAGES, slug + ".jsonl"), "rb") as fh:
                data = fh.read().replace(b"\r\n", b"\n")
            self.assertEqual(hashlib.sha256(data).hexdigest(), want, slug)

    def test_every_volume_is_live_and_the_pilots_are_among_them(self):
        files = {os.path.basename(p)[:-6] for p in glob.glob(os.path.join(PASSAGES, "*.jsonl"))}
        self.assertEqual(set(LIVE), files)
        self.assertEqual(len(LIVE), 28)
        self.assertLessEqual(set(PILOT_HASHES), set(LIVE))


class Exclusions(unittest.TestCase):
    def test_no_passage_by_an_excluded_author(self):
        bad = [r["id"] for r in all_rows() if r["author"] in EXCLUDED_AUTHORS]
        self.assertEqual(bad, [])

    def test_owner_list_is_present(self):
        for name in ("Tertullian", "Cyprian", "Jerome", "Novatian", "Lactantius", "Rufinus",
                     "Minucius Felix", "Commodian", "Arnobius", "Gennadius"):
            self.assertIn(name, EXCLUDED_AUTHORS)

    def test_committed_yaml_lists_every_excluded_author(self):
        with open(os.path.join(ROOT, "data", "excluded-authors.yaml"), encoding="utf-8") as fh:
            recs = parse_records(fh.read())
        self.assertEqual({r["author"] for r in recs} >= set(EXCLUDED_AUTHORS), True)
        for r in recs:
            self.assertIn("Latin West", r["reason"] if r["author"] in EXCLUDED_AUTHORS else "Latin West")

    def test_kept_authors_are_still_present(self):
        seen = set()
        for path in glob.glob("data/passages/anf-*.jsonl"):
            with open(path, encoding="utf-8") as fh:
                for line in fh:
                    seen.add(json.loads(line)["author"])
        for name in ("Hippolytus of Rome", "Clement of Rome", "Caius of Rome", "Origen", "Irenaeus of Lyons"):
            self.assertIn(name, seen)

    def test_drop_excluded_counts(self):
        recs = [{"author": "Tertullian"}, {"author": "Origen"}, {"author": "Tertullian"}]
        kept, dropped = split.drop_excluded(recs)
        self.assertEqual(kept, [{"author": "Origen"}])
        self.assertEqual(dropped, {"Tertullian": 2})

    def test_yaml_roundtrip_keeps_other_volumes(self):
        d = make_source({})
        path = os.path.join(d, "ex.yaml")
        split.write_exclusions(path, {"Jerome": {"vol-a": 3, "vol-b": 4}})
        self.assertEqual(split.read_exclusions(path)["Jerome"], {"vol-a": 3, "vol-b": 4})


class Staging(unittest.TestCase):
    def test_staged_volumes_stay_out_of_the_site_index(self):
        d = make_source({})
        for slug in ("live-vol", "staged-vol"):
            with open(os.path.join(d, slug + ".jsonl"), "w", encoding="utf-8") as fh:
                fh.write(json.dumps({"id": slug + ":1", "source": slug, "text": "x" * 70}) + "\n")
        man = os.path.join(d, "manifest.json")
        with open(man, "w", encoding="utf-8") as fh:
            json.dump({"included": [{"slug": "live-vol", "live": True},
                                    {"slug": "staged-vol", "live": False}]}, fh)
        self.assertEqual([p["source"] for p in tag.load_passages(d, man)], ["live-vol"])
        self.assertEqual(len(tag.load_passages(d)), 2)

    def test_manifest_flags_match_profiles(self):
        with open(os.path.join(ROOT, "data", "manifest.json"), encoding="utf-8") as fh:
            m = json.load(fh)
        for item in m["included"]:
            self.assertEqual(item["live"], item["slug"] in LIVE, item["slug"])
        self.assertTrue(set(PROFILES) <= {i["slug"] for i in m["included"]})


LINES_A = ["Homily I."] + ["Alpha beta gamma delta line %d of the first homily here and there." % i for i in range(8)] + [
    "to the Father be glory. Amen.", "", "Homily II."] + ["Second homily words go on and on about nothing much line %d." % i for i in range(8)]


class Rules(unittest.TestCase):
    def profile(self, **extra):
        p = {"short": "t", "style": "plain", "author": "A", "author_short": "A", "auto_rules": False,
             "works": [("w", "Work", "w", "Homily", "generic")], "anchors": [], "skip_markers": [],
             "sequential": True}
        p.update(extra)
        return p

    def segment(self, lines, profile):
        return split.segment([(i + 1, t) for i, t in enumerate(lines)], profile, "t")

    def test_sequential_work_starts_at_first_homily_one(self):
        works = self.segment(["preface text", "Homily I.", "body one"] + ["x"], self.profile())
        self.assertEqual([w["slug"] for w in works], ["w"])
        self.assertEqual(len(works[0]["units"]), 1)

    def test_start_line_hides_contents_copy(self):
        lines = ["Homily I.", "toc", "Homily I.", "real body"]
        works = self.segment(lines, self.profile(start_line=3))
        self.assertEqual(works[0]["units"][0].lines[0][1], "real body")

    def test_end_re_stops_the_work(self):
        works = self.segment(["Homily I.", "body", "INDEX OF SUBJECTS.", "Homily II.", "index"],
                             self.profile(anchors=[("work", 1, "Homily I.", "w")], sequential=False,
                                          end_re=[r"^INDEX OF SUBJECTS"]))
        self.assertEqual(len(works[0]["units"]), 1)

    def test_dynamic_works_start_where_numbering_restarts(self):
        prof = self.profile(sequential=False, works=[], dynamic_works={"title_re": r"^The Epistle .*$", "mode": "chaptitle"})
        lines = ["The Epistle of A", "Chapter I.—One", "alpha", "Chapter II.—Two", "beta",
                 "The Epistle of B", "Chapter I.—One again", "gamma"]
        works = self.segment(lines, prof)
        self.assertEqual([w["title"] for w in works], ["The Epistle of A", "The Epistle of B"])
        self.assertEqual([len(w["units"]) for w in works], [2, 1])

    def test_chaptitle_units_and_book_prefix(self):
        prof = self.profile(sequential=False, prefix_kinds=("book",), prefix_apply=("chapter",),
                            works=[("w", "Work", "w", "Chapter", "chaptitle")],
                            anchors=[("work", 1, "Book I.", "w")])
        works = self.segment(["Book I.", "Chapter I.—Start", "text", "Book II.", "Chapter I.—Again", "more"], prof)
        self.assertEqual([u.label for u in works[0]["units"]], ["Book 1, Chapter 1", "Book 2, Chapter 1"])

    def test_footer_heading_is_recovered_once_per_book(self):
        lines = ["body one", "10", "Book VI.", "--- Page 2 ---", "body two", "11", "Book VI.", "--- Page 3 ---", "body three"]
        markers = [i + 1 for i, ln in enumerate(lines) if ln.startswith("--- Page")]
        cleaned = split.strip_pdf_furniture(lines)
        out = split.add_footer_headings(lines, cleaned, markers, r"^Book [IVXL]+\.?$")
        self.assertEqual([t for _, t in out if t == "Book VI."], ["Book VI."])
        self.assertEqual(out[0][1], "Book VI.")

    def test_bracket_sections_become_numbered(self):
        d = make_source({"v": (None, "Homily I.\n" + "word " * 80 + "\n[2.] Second part " + "w " * 140 + "\n")})
        prof = self.profile(bracket_sections=True, implicit_first_section="auto", style="pdf")
        old = split.PROFILES
        split.PROFILES = {"v": prof}
        try:
            recs = split.split_volume(d, "v")
        finally:
            split.PROFILES = old
        self.assertEqual([r["sec"] for r in recs], [1, 2])

    def test_implicit_first_section_only_when_a_second_is_printed(self):
        prof = self.profile(implicit_first_section="auto", style="pdf")
        self.assertIsNone(self.split_one("Homily I.\n" + "plain words " * 40 + "\n", prof)[0]["sec"])

    def split_one(self, text, prof):
        d = make_source({"v": (None, text)})
        old = split.PROFILES
        split.PROFILES = {"v": prof}
        try:
            return split.split_volume(d, "v")
        finally:
            split.PROFILES = old


class Data(unittest.TestCase):
    def test_every_passage_has_author_and_work(self):
        for r in all_rows():
            self.assertTrue(r["author"] and r["author_short"] and r["work"], r["id"])


if __name__ == "__main__":
    unittest.main()
