import unittest

from fsearch.chunk import build_chunks, chunk_vector_id, corpus_chunks, JOIN
from fsearch.embedding import model_slug, study_config, CONFIG


def P(n, text, author="A", work="W", unit="U1"):
    return {"id": "%s:%s:%s:p%d" % (author, work, unit, n), "author": author, "author_short": author, "work": work,
            "unit": unit, "unit_title": None, "text": text}


class Chunk(unittest.TestCase):
    def test_merges_in_order_under_the_cap_and_keeps_ids(self):
        ps = [P(i, "x" * 900) for i in range(1, 6)]
        cs = build_chunks(ps, 2000)  # 900+2+900 = 1802 fits, a third would be 2704
        self.assertEqual([c["passage_ids"] for c in cs], [[p["id"] for p in ps[0:2]], [p["id"] for p in ps[2:4]], [ps[4]["id"]]])
        self.assertEqual(cs[0]["text"], ("x" * 900) + JOIN + ("x" * 900))
        self.assertEqual(cs[0]["id"], ps[0]["id"] + "+1")
        self.assertEqual(cs[2]["id"], ps[4]["id"])
        self.assertTrue(all(len(c["text"]) <= 2000 for c in cs))

    def test_never_across_unit_work_or_author(self):
        ps = [P(1, "a"), P(2, "b", unit="U2"), P(3, "c", unit="U2", work="W2"), P(4, "d", unit="U2", work="W2", author="B"), P(5, "e", unit="U2", work="W2", author="B")]
        cs = build_chunks(ps, 2000)
        self.assertEqual([len(c["passage_ids"]) for c in cs], [1, 1, 1, 2])

    def test_mixed_author_volume_splits_on_author_alone(self):
        ps = [P(1, "a", author="A"), P(2, "b", author="A"), P(3, "c", author="B"), P(4, "d", author="B"), P(5, "e", author="A")]
        for p in ps:  # same work and unit throughout, as in a collected-works volume
            p["work"], p["unit"] = "W", "U"
        cs = build_chunks(ps, 2000)
        self.assertEqual([(c["author"], len(c["passage_ids"])) for c in cs], [("A", 2), ("B", 2), ("A", 1)])

    def test_long_passage_stands_alone_and_every_passage_appears_once(self):
        ps = [P(1, "a" * 100), P(2, "b" * 2400), P(3, "c" * 100)]
        cs = build_chunks(ps, 2000)
        self.assertEqual([c["passage_ids"] for c in cs], [[ps[0]["id"]], [ps[1]["id"]], [ps[2]["id"]]])
        self.assertEqual([i for c in cs for i in c["passage_ids"]], [p["id"] for p in ps])

    def test_cache_names_keep_production_and_study_apart(self):
        self.assertEqual(model_slug(CONFIG), "embeddinggemma-2-128-chunk2000")
        self.assertEqual(model_slug(study_config(768)), "embeddinggemma-2-768")
        self.assertEqual(model_slug(study_config(128)), "embeddinggemma-2-128")
        self.assertEqual(model_slug(study_config(128, 2000)), "embeddinggemma-2-128-chunk2000")
        self.assertEqual(CONFIG["dimensions"], 128)  # the study never mutates the production config


class Numbering(unittest.TestCase):
    """The chunk number is the position in corpus_chunks(); the exporter, the shards, the topic tags and the Worker all use it."""

    def test_numbering_is_stable_and_complete(self):
        passages, chunks = corpus_chunks()
        again = corpus_chunks()[1]
        self.assertEqual([c["id"] for c in chunks], [c["id"] for c in again])
        self.assertEqual((len(passages), len(chunks)), (36227, 26181))
        flat = [pid for c in chunks for pid in c["passage_ids"]]
        self.assertEqual(flat, [p["id"] for p in passages])  # every passage in exactly one chunk, in file order
        self.assertEqual(len({c["id"] for c in chunks}), len(chunks))

    def test_files_are_read_in_name_order_without_a_manifest_filter(self):
        import glob
        import os
        from fsearch import ROOT
        names = sorted(os.path.basename(p)[:-6] for p in glob.glob(os.path.join(ROOT, "data", "passages", "*.jsonl")))
        passages = corpus_chunks()[0]
        order = []
        for p in passages:
            if not order or order[-1] != p["source"]:
                order.append(p["source"])
        self.assertEqual(order, names)

    def test_vector_ids_are_short(self):
        self.assertEqual([chunk_vector_id(n) for n in (0, 7, 26380)], ["c0", "c7", "c26380"])

    def test_a_chunk_keeps_its_passage_texts_and_citations_in_order(self):
        _, chunks = corpus_chunks()
        multi = [c for c in chunks if len(c["passage_ids"]) > 1][0]
        self.assertEqual(len(multi["texts"]), len(multi["passage_ids"]))
        self.assertEqual(len(multi["citations"]), len(multi["passage_ids"]))
        self.assertEqual(multi["text"], JOIN.join(multi["texts"]))

    def test_first_passage_ids_fit_the_analytics_validator(self):
        import re
        _, chunks = corpus_chunks()
        rx = re.compile(r"^[A-Za-z0-9._:\-]{1,120}$")  # PASSAGE_ID in functions/_lib/validate.js
        self.assertEqual([c["passage_ids"][0] for c in chunks if not rx.match(c["passage_ids"][0])], [])


if __name__ == "__main__":
    unittest.main()
