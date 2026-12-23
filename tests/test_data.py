"""Invariants on the committed pilot data. These run without the source corpus."""
import glob
import json
import os
import re
import unittest

from fsearch import tag
from fsearch.profiles import LIVE
from fsearch.textsources import HAND_CORRECTED

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PASSAGES = glob.glob(os.path.join(ROOT, "data", "passages", "*.jsonl"))


def rows():
    out = []
    for path in PASSAGES:
        with open(path, encoding="utf-8") as fh:
            out.extend(json.loads(line) for line in fh if line.strip())
    return out


@unittest.skipUnless(PASSAGES, "no committed passages")
class Passages(unittest.TestCase):
    def test_ids_unique_and_fields_present(self):
        data = rows()
        self.assertEqual(len({r["id"] for r in data}), len(data))
        for r in data:
            for key in ("id", "source", "author", "work", "unit", "citation", "text"):
                if key == "text" and r["source"] in HAND_CORRECTED:
                    self.assertIsInstance(r.get(key), str, r["id"])  # may be empty: it was all footnote
                    continue
                self.assertTrue(r.get(key), (key, r["id"]))
            self.assertTrue(r["citation"].startswith(r["author_short"]), r["id"])

    def test_no_editorial_furniture_in_passage_text(self):
        pat = re.compile(r"prebendary of|--- Page|Previous Page|translated with introduction|Christian Classics Ethereal")
        bad = [r["id"] for r in rows() if pat.search(r["text"])]
        self.assertEqual(bad, [])

    def test_passage_length_bounds(self):
        empty = 0
        for r in rows():
            # hand-cleaned scans keep their ids: a passage left short or empty had footnotes removed from it
            if r["source"] in HAND_CORRECTED:
                empty += not r["text"]
            else:
                self.assertGreaterEqual(len(r["text"]), 60, r["id"])
            self.assertLessEqual(len(r["text"]), 2600, r["id"])
        self.assertEqual(empty, 116)

    def test_every_volume_with_a_file_is_live_and_john_of_damascus_is_not(self):
        with open(os.path.join(ROOT, "data", "manifest.json"), encoding="utf-8") as fh:
            m = json.load(fh)
        files = {r["source"] for r in rows()}
        self.assertEqual(len(files), 28)
        live = {i["slug"] for i in m["included"] if i["live"]}
        self.assertEqual(live, files)
        self.assertEqual(live, set(LIVE))
        john = [i for i in m["included"] if i["slug"] == "john-of-damascus-orthodox-faith"]
        self.assertEqual([i["live"] for i in john], [False])

    def test_every_volume_on_disk_is_in_the_manifest(self):
        with open(os.path.join(ROOT, "data", "manifest.json"), encoding="utf-8") as fh:
            slugs = {i["slug"] for i in json.load(fh)["included"]}
        self.assertLessEqual({r["source"] for r in rows()}, slugs)


class Tags(unittest.TestCase):
    def test_committed_tags_use_only_the_vocabulary(self):
        path = os.path.join(ROOT, "data", "tags", "keyword.jsonl")
        if not os.path.exists(path):
            self.skipTest("no tags built")
        vocab = [t["id"] for t in tag.load_vocab()]
        ids = {r["id"] for r in rows()}
        self.assertEqual(tag.validate_rows(tag.read_rows(path), vocab, ids), [])


class Manifest(unittest.TestCase):
    def test_notice_lists_every_bundled_volume(self):
        path = os.path.join(ROOT, "data", "manifest.json")
        if not os.path.exists(path):
            self.skipTest("no manifest")
        with open(path, encoding="utf-8") as fh:
            m = json.load(fh)
        with open(os.path.join(ROOT, "NOTICE"), encoding="utf-8") as fh:
            notice = fh.read()
        for item in m["included"]:
            if item["bundled"]:
                self.assertIn(item["slug"], notice)

    def test_public_manifest_lists_included_only(self):
        path = os.path.join(ROOT, "data", "manifest.json")
        if not os.path.exists(path):
            self.skipTest("no manifest")
        with open(path, encoding="utf-8") as fh:
            m = json.load(fh)
        self.assertEqual(m["mode"], "public")
        self.assertEqual(m["included_count"], len(m["included"]))
        for item in m["included"]:
            self.assertEqual(item["license"].lower().replace(" ", "-"), "public-domain")

class TranscriptionSources(unittest.TestCase):
    def test_notice_and_manifest_record_every_transcribed_volume_and_status_keeps_it(self):
        from fsearch.status import notice_text
        from fsearch.textsources import STATEMENT, TEXT_SOURCES
        with open(os.path.join(ROOT, "NOTICE"), encoding="utf-8") as fh:
            notice = fh.read()
        with open(os.path.join(ROOT, "data", "manifest.json"), encoding="utf-8") as fh:
            manifest = json.load(fh)
        rows = {r["slug"]: r for r in manifest["included"]}
        for text in (notice, notice_text(notice, manifest)):
            self.assertIn("Transcription source", text)
            section = " ".join(text.split("Transcription source", 1)[1].split())
            self.assertIn("tertullian.org", section)
            self.assertIn(STATEMENT, section)
            for slug, source in TEXT_SOURCES.items():
                self.assertIn(slug, section)
                self.assertEqual(rows[slug]["text_source"], source)


if __name__ == "__main__":
    unittest.main()
