import json
import os
import random
import shutil
import subprocess
import unittest

from fsearch import ROOT
from fsearch.fuse import rrf
from fsearch import index as fidx
from fsearch import semantic


class Rrf(unittest.TestCase):
    def test_known_values(self):
        self.assertEqual(rrf([[5, 3, 9], [3, 5]]), [3, 5, 9])
        self.assertEqual(rrf([[7], [4]]), [4, 7])
        self.assertEqual(rrf([[1, 2, 3]]), [1, 2, 3])
        self.assertEqual(rrf([[], []]), [])

    def test_item_in_both_lists_beats_item_in_one(self):
        self.assertEqual(rrf([[1, 2], [3, 2]])[0], 2)


class TagRule(unittest.TestCase):
    def test_nearest_rank(self):
        self.assertEqual(semantic.nearest_rank(list(range(1, 101)), 0.99), 99)
        self.assertEqual(semantic.nearest_rank([5.0], 0.99), 5.0)
        self.assertEqual(semantic.nearest_rank(list(range(1, 11)), 0.99), 10)

    def test_top_n_and_floor_both_apply(self):
        pids = ["p%02d" % i for i in range(20)]
        # topic a: scores fall from 0.95; topic b: all low, so only the floor decides
        a = [0.95 - 0.01 * i for i in range(20)]
        b = [0.10 + 0.001 * i for i in range(20)]
        rows, floor = semantic.assign([a, b], ["a", "b"], pids, top_n=3, percentile=0.90)
        self.assertEqual([r["id"] for r in rows if r["topic"] == "a"], pids[:3])  # top N binds
        rows, floor = semantic.assign([a, b], ["a", "b"], pids, top_n=10, percentile=0.90)
        self.assertAlmostEqual(floor, 0.91)
        self.assertEqual([r["id"] for r in rows if r["topic"] == "a"], pids[:5])  # the floor binds
        self.assertEqual([r for r in rows if r["topic"] == "b"], [])
        self.assertTrue(all(r["source"] == "semantic" for r in rows))

    def test_ties_break_by_id_and_rows_are_sorted(self):
        pids = ["b", "a", "c"]
        rows, _ = semantic.assign([[0.5, 0.5, 0.5]], ["t"], pids, top_n=2, percentile=0.1)
        self.assertEqual([r["id"] for r in rows], ["a", "b"])

    def test_score_is_rounded_to_three_decimals(self):
        rows, _ = semantic.assign([[0.123456, 0.9]], ["t"], ["x", "y"], top_n=2, percentile=0.1)
        self.assertEqual([r["score"] for r in rows], [0.9, 0.123])

    def test_pure_python_matches_numpy(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        rnd = random.Random(3)
        t = [semantic.normalise([rnd.gauss(0, 1) for _ in range(16)]) for _ in range(4)]
        p = [semantic.normalise([rnd.gauss(0, 1) for _ in range(16)]) for _ in range(30)]
        fast = semantic.score_matrix(t, p)
        slow = [[sum(a * b for a, b in zip(tv, pv)) for pv in p] for tv in t]
        for r1, r2 in zip(fast, slow):
            for x, y in zip(r1, r2):
                self.assertAlmostEqual(x, y, places=12)

    def test_normalise(self):
        self.assertAlmostEqual(sum(x * x for x in semantic.normalise([3.0, 4.0])), 1.0)


PASSAGES = [{"id": "p%d" % i, "author": "A", "work": "W", "citation": "c", "text": "t%d" % i} for i in range(6)]
TOPICS = [{"id": "x", "name": "X", "definition": "d", "cues": ["c"]}]


class Union(unittest.TestCase):
    def test_union_order_and_sources(self):
        tags = {"p1": [["x", 5]], "p3": [["x", 2]]}
        sem = {"p3": [("x", 0.7)], "p2": [("x", 0.9)], "p5": [("x", 0.8)]}
        index, _ = fidx.build(PASSAGES, tags, TOPICS, sem)
        self.assertEqual(index["topic_keyword"]["x"], [1, 3])
        self.assertEqual(index["topic_semantic"]["x"], [2, 5, 3])
        self.assertEqual(index["topic_passages"]["x"], [1, 3, 2, 5])  # keyword first, then semantic-only by cosine
        self.assertEqual(index["topics"][0]["count"], 4)

    def test_eval_semantic_topic_list_is_best_first(self):
        sem = {"p0": [("x", 0.65)], "p1": [("x", 0.9)], "p2": [("x", 0.7)], "p3": [("x", 0.9)], "p4": [("x", 0.8)]}
        index, _ = fidx.build(PASSAGES, {"p5": [["x", 9]]}, TOPICS, sem)
        lst = index["topic_semantic"]["x"]
        self.assertEqual(lst, [1, 3, 4, 2, 0])  # descending cosine, ties in book order
        score = {pos: s[0][1] for pid, s in sem.items() for pos in [int(pid[1:])]}
        self.assertEqual([score[n] for n in lst], sorted((score[n] for n in lst), reverse=True))

    def test_without_semantic_tags_nothing_changes(self):
        tags = {"p1": [["x", 5]], "p3": [["x", 2]]}
        index, _ = fidx.build(PASSAGES, tags, TOPICS)
        self.assertEqual(index["topic_passages"], index["topic_keyword"])

    def test_committed_semantic_tags_are_valid(self):
        path = os.path.join(ROOT, "data", "tags", "semantic.jsonl")
        if not os.path.exists(path):
            self.skipTest("no semantic tags yet")
        from fsearch.tag import load_passages, load_vocab
        pids = {p["id"] for p in load_passages(os.path.join(ROOT, "data", "passages"))}
        tids = {t["id"] for t in load_vocab()}
        meta = json.load(open(os.path.join(ROOT, "data", "tags", "semantic.meta.json"), encoding="utf-8"))
        per_topic = {}
        for row in semantic.read_semantic(path):
            self.assertEqual(set(row), {"id", "topic", "score", "source"})
            self.assertEqual(row["source"], "semantic")
            self.assertIn(row["id"], pids)
            self.assertIn(row["topic"], tids)
            self.assertGreaterEqual(round(row["score"], 3), round(meta["floor"], 3))
            per_topic[row["topic"]] = per_topic.get(row["topic"], 0) + 1
        self.assertTrue(all(n <= meta["top_n"] for n in per_topic.values()))


class ChunkTags(unittest.TestCase):
    """data/tags/semantic-chunks.jsonl: checked from the committed files alone, no data-private."""

    @classmethod
    def setUpClass(cls):
        from fsearch.chunk import corpus_chunks
        from fsearch.tag import load_vocab
        cls.chunks = corpus_chunks()[1]
        cls.tids = [t["id"] for t in load_vocab()]
        cls.rows = semantic.read_chunk_tags()

    def test_the_committed_file_is_valid_for_the_committed_passages(self):
        self.assertEqual(semantic.validate_chunk_tags(self.rows, self.chunks, self.tids), [])
        self.assertEqual(len(self.rows), 40 * len(self.tids))

    def test_load_returns_chunk_numbers_best_first(self):
        by = semantic.load_chunk_tags(self.chunks, self.tids)
        self.assertEqual(sorted(by), sorted(self.tids))
        self.assertTrue(all(len(v) == 40 for v in by.values()))
        first = [r for r in self.rows if r["topic"] == self.tids[0]]
        self.assertEqual(by[self.tids[0]], [r["n"] for r in first])
        self.assertEqual([r["score"] for r in first], sorted((r["score"] for r in first), reverse=True))

    def test_a_row_whose_id_does_not_match_its_chunk_number_fails(self):
        bad = [dict(r) for r in self.rows]
        bad[3]["n"] = (bad[3]["n"] + 1) % len(self.chunks)
        errors = semantic.validate_chunk_tags(bad, self.chunks, self.tids)
        self.assertTrue(any("stale numbering" in e for e in errors), errors[:3])

    def test_other_problems_are_caught(self):
        rows = [dict(r) for r in self.rows]
        self.assertTrue(semantic.validate_chunk_tags(rows[:-1], self.chunks, self.tids))                     # a topic is short
        self.assertTrue(semantic.validate_chunk_tags(rows + [dict(rows[0])], self.chunks, self.tids))        # a topic has 41
        out = [dict(r) for r in rows]; out[0]["n"] = len(self.chunks)
        self.assertTrue(any("out of range" in e for e in semantic.validate_chunk_tags(out, self.chunks, self.tids)))
        unk = [dict(r) for r in rows]; unk[0]["topic"] = "nope"
        self.assertTrue(any("unknown topic" in e for e in semantic.validate_chunk_tags(unk, self.chunks, self.tids)))
        extra = [dict(r) for r in rows]; extra[0]["x"] = 1
        self.assertTrue(any("exactly" in e for e in semantic.validate_chunk_tags(extra, self.chunks, self.tids)))

    def test_the_rule_is_top_40_with_no_floor_and_is_recorded(self):
        meta = json.load(open(os.path.join(ROOT, "data", "tags", "semantic-chunks.meta.json"), encoding="utf-8"))
        self.assertEqual((meta["top_n"], meta["floor"], meta["dimensions"], meta["chunks"]), (40, None, 128, 26381))
        self.assertIn("no global floor", meta["rule"])

    def test_selection_is_the_top_n_by_cosine_with_ties_by_chunk_number(self):
        chunks = [{"passage_ids": ["p%d" % i]} for i in range(5)]
        rows = semantic.chunk_tag_rows(["t"], [[1.0, 0.0]], [[1.0, 0.0], [0.0, 1.0], [1.0, 0.0], [0.6, 0.8], [-1.0, 0.0]], chunks, top_n=3)
        self.assertEqual([(r["n"], r["id"], r["score"]) for r in rows], [(0, "p0", 1.0), (2, "p2", 1.0), (3, "p3", 0.6)])


class EvalSkips(unittest.TestCase):
    def test_semantic_modes_are_skipped_without_vectors(self):
        import sys
        sys.path.insert(0, ROOT)
        from evals import run as evals
        from unittest import mock
        gold = [{"id": "q01", "query": "fasting"}]
        ix = mock.Mock()
        ix.store = {"id": ["p1"]}
        with mock.patch.object(semantic, "store_path", return_value=os.path.join(ROOT, "data-private", "nope.jsonl")):
            self.assertIsNone(evals.load_semantic_rankings(gold, ix))

    def test_baseline_has_only_the_v1_modes(self):
        base = json.load(open(os.path.join(ROOT, "evals", "baseline.json"), encoding="utf-8"))
        self.assertEqual(sorted(base), ["both", "kw", "topic", "topic_cov"])


if __name__ == "__main__":
    unittest.main()
