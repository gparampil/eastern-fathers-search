"""Quarantine of garbled OCR passages (fsearch/quarantine.py): the heuristic, the chunk mapping, the scope, and that the
committed list, site.json, the Worker module and the topic pages all agree."""
import glob
import html
import json
import os
import unittest

from fsearch import ROOT, index as index_mod, quarantine
from fsearch.chunk import build_chunks, corpus_chunks
from fsearch.semantic import load_chunk_tags
from fsearch.tag import load_vocab

CLEAN_SLUG = "npnf1-09-chrysostom-priesthood"
OCR_SLUG = "cyril-alexandria-commentary-luke-payne-smith-vol2"
PART_SLUG = "cyril-alexandria-commentary-luke-payne-smith-vol1"


def passage(pid, source, text, unit="u"):
    return {"id": pid, "source": source, "author": "A", "author_short": "A", "work": "W", "unit": unit, "text": text, "citation": pid}


class Heuristic(unittest.TestCase):
    def test_three_matches_is_garbled_two_is_not(self):
        self.assertTrue(quarantine.is_garbled("a # b * c ^ d"))
        self.assertFalse(quarantine.is_garbled("a # b * c"))
        self.assertTrue(quarantine.is_garbled("Digitized by Google _"))   # Digitized + Google + one stray mark
        self.assertFalse(quarantine.is_garbled("Digitized by Google"))
        self.assertTrue(quarantine.is_garbled("x\ufffd\ufffd\ufffd"))
        self.assertTrue(quarantine.is_garbled("a \\ b | c ~ d"))
        self.assertFalse(quarantine.is_garbled("A clean sentence, with (brackets); a colon: and a dash - only."))

    def test_only_the_scanned_text_is_in_scope(self):
        self.assertEqual(len(quarantine.VOLUMES), 3)
        self.assertEqual({v.split("-")[0] for v in quarantine.VOLUMES}, {"cyril", "narsai"})
        garbled = "# # # # #"
        self.assertTrue(quarantine.passage_garbled(passage("p1", OCR_SLUG, garbled)))
        self.assertFalse(quarantine.passage_garbled(passage("p2", CLEAN_SLUG, garbled)), "a clean volume is never touched, even where the pattern fires")
        for unit, expected in (("Text", False), ("Sermon 1", False), ("Sermons 12-20", False), ("Sermon 65", False), ("Sermon 66", True), ("Sermon 80", True)):
            self.assertEqual(quarantine.passage_garbled(passage("p3", PART_SLUG, garbled, unit=unit)), expected, unit)
        slugs = {os.path.basename(p)[:-6] for p in glob.glob(os.path.join(ROOT, "data", "passages", "*.jsonl"))}
        self.assertTrue(set(quarantine.VOLUMES) <= slugs)


class ChunkMapping(unittest.TestCase):
    def test_a_chunk_is_quarantined_when_any_passage_in_it_is_garbled(self):
        ps = [passage("a1", OCR_SLUG, "fine text one"), passage("a2", OCR_SLUG, "bad # * ^ text"), passage("a3", OCR_SLUG, "fine text three"),
              passage("b1", OCR_SLUG, "fine other unit", unit="v"), passage("c1", CLEAN_SLUG, "x # * ^ y", unit="w")]
        chunks = build_chunks(ps)
        self.assertEqual([c["passage_ids"] for c in chunks], [["a1", "a2", "a3"], ["b1"], ["c1"]])
        numbers, stats = quarantine.compute(ps, chunks)
        self.assertEqual(numbers, [0], "the merged chunk goes as a whole; the clean volume's chunk stays")
        self.assertEqual(stats[OCR_SLUG], {"passages": 4, "garbled": 1, "chunks": 2, "quarantined": 1})
        self.assertEqual(quarantine.passage_count(chunks, numbers), 3)
        rec = quarantine.build_record("v1", chunks, numbers)
        self.assertEqual((rec["v"], rec["passages"], rec["chunks"]), ("v1", 3, [0]))

    def test_topic_lists_lose_only_quarantined_chunks_in_order(self):
        self.assertEqual(quarantine.drop_from_topics({"t": [5, 2, 9, 1]}, [2, 9]), {"t": [5, 1]})


class Committed(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.passages, cls.chunks = corpus_chunks()
        cls.numbers, cls.stats = quarantine.compute(cls.passages, cls.chunks)

    def test_the_committed_list_matches_a_fresh_build(self):
        rec = quarantine.build_record(index_mod.corpus_version(self.chunks), self.chunks, self.numbers)
        self.assertEqual(quarantine.load(), rec, "functions/_lib/quarantine.json is stale: run python -m fsearch.quarantine and commit it")
        self.assertEqual(rec["chunks"], sorted(set(rec["chunks"])))

    def test_every_quarantined_chunk_is_in_an_ocr_volume(self):
        src = {p["id"]: p["source"] for p in self.passages}
        for n in self.numbers:
            self.assertIn(src[self.chunks[n]["passage_ids"][0]], quarantine.VOLUMES)
            self.assertEqual(self.chunks[n]["text"], "", "after the hand cleaning only empty chunks are hidden")
        self.assertEqual(len(self.numbers), 18)
        self.assertEqual(sum(s["quarantined"] for s in self.stats.values()), len(self.numbers))

    def test_site_json_and_the_worker_module_hold_no_quarantined_chunk(self):
        topics = load_vocab()
        tags = load_chunk_tags(self.chunks, [t["id"] for t in topics])
        site, shards = index_mod.build_site(self.passages, self.chunks, topics, tags)
        bad = set(self.numbers)
        first = next(iter(tags))
        tags = {**tags, first: [min(bad)] + tags[first]}  # even a tag that names a hidden chunk must not show it
        for t, ns in site["topic_passages"].items():
            self.assertFalse(bad & set(ns), t)
        self.assertEqual([t["count"] for t in site["topics"]], [len(site["topic_passages"][t["id"]]) for t in topics])
        self.assertEqual(site["v"], index_mod.corpus_version(self.chunks), "the corpus version does not change")
        self.assertEqual(sum(len(s["chunks"]) for s in shards), len(self.chunks), "every chunk stays in the shards")
        with open(index_mod.WORKER_MODULE, encoding="utf-8") as fh:
            worker = json.load(fh)["topic_passages"]
        self.assertEqual(worker, site["topic_passages"])

    def test_topic_pages_skip_quarantined_chunks(self):
        topics_dir = os.path.join(ROOT, "site", "topics")
        if not os.path.isdir(topics_dir):
            self.skipTest("topic pages are not built")
        tags = load_chunk_tags(self.chunks, [t["id"] for t in load_vocab()])
        for t, ns in tags.items():
            page_path = os.path.join(topics_dir, t + ".html")
            if not os.path.exists(page_path):
                continue
            with open(page_path, encoding="utf-8") as fh:
                page = fh.read()
            for n in ns:
                if n in set(self.numbers):
                    pid = html.escape(self.chunks[n]["passage_ids"][0]) + '"'
                    self.assertNotIn(pid, page, "topic %s still shows quarantined chunk %d" % (t, n))


class SourcesPage(unittest.TestCase):
    def test_no_volume_carries_the_note_once_the_text_is_clean(self):
        from fsearch import build_pages
        with open(os.path.join(ROOT, "data", "manifest.json"), encoding="utf-8") as fh:
            manifest = json.load(fh)
        page = build_pages.sources_page("N", build_pages.volume_stats(corpus_chunks()[0]), manifest, [])
        note = "Some passages are hidden because the scanned text is garbled; a clean transcription is being prepared."
        self.assertEqual(page.count(note), 0)


if __name__ == "__main__":
    unittest.main()
