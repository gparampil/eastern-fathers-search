import contextlib
import io
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from fsearch import ROOT, embed
from fsearch.chunk import corpus_chunks
from fsearch.embedding import CONFIG, LEGACY_768, doc_text, text_key


def make_server(mode):
    calls = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            calls.append(len(body["texts"]))
            n = len(body["texts"]) - (1 if mode == "short" else 0)
            dims = LEGACY_768["dimensions"] - (1 if mode == "dims" else 0)
            out = json.dumps({"embeddings": [[0.1] * dims for _ in range(n)], "tokens": 7}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, calls


class Embed(unittest.TestCase):
    def run_embed(self, mode, out_dir):
        srv, calls = make_server(mode)
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                return embed.run("http://127.0.0.1:%d" % srv.server_port, os.path.join(ROOT, "data", "passages"),
                                 limit=5, out_dir=out_dir, cfg=LEGACY_768, workers=2), calls
        finally:
            srv.shutdown()
            srv.server_close()

    def test_writes_vectors_and_resumes_without_calling_again(self):
        with tempfile.TemporaryDirectory() as d:
            usage, calls = self.run_embed("ok", d)
            self.assertGreater(usage["calls"], 0)
            rows = embed.read_store(embed.store_path(d, LEGACY_768))
            kinds = {k for k, _ in rows}
            self.assertEqual(kinds, {"topic", "gold", "passage"})
            self.assertEqual(len([1 for k, _ in rows if k == "passage"]), 5)
            self.assertTrue(all(len(r["v"]) == 768 for r in rows.values()))
            usage2, calls2 = self.run_embed("ok", d)
            self.assertEqual(calls2, [])  # everything cached
            self.assertEqual(usage2["calls"], 0)

    def test_a_truncated_last_line_is_ignored_and_redone(self):
        with tempfile.TemporaryDirectory() as d:
            self.run_embed("ok", d)
            path = embed.store_path(d, LEGACY_768)
            lines = open(path, encoding="utf-8").read().splitlines()
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("\n".join(lines[:-1]) + "\n" + lines[-1][:50])
            usage, _ = self.run_embed("ok", d)
            self.assertGreater(usage["calls"], 0)
            self.assertEqual(len(embed.read_store(path)), len(lines))

    def test_wrong_count_or_dimensions_abort(self):
        for mode in ("short", "dims"):
            with tempfile.TemporaryDirectory() as d:
                with self.assertRaises(RuntimeError):
                    self.run_embed(mode, d)

    def test_changed_template_invalidates_cache(self):
        with tempfile.TemporaryDirectory() as d:
            self.run_embed("ok", d)
            cfg = dict(LEGACY_768, doc_template="doc: {title} // {text}")
            srv, calls = make_server("ok")
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    embed.run("http://127.0.0.1:%d" % srv.server_port, os.path.join(ROOT, "data", "passages"),
                              limit=5, out_dir=d, cfg=cfg, workers=1)
            finally:
                srv.shutdown()
            srv.server_close()
            self.assertEqual(sum(calls) >= 5, True)


def fake_store(chunks, cfg=CONFIG, dims=None):
    return {("chunk", c["id"]): {"kind": "chunk", "id": c["id"], "key": text_key(doc_text(c, cfg), cfg),
                                 "v": [round(0.001 * (n % 97 + 1), 4)] * (dims or cfg["dimensions"])}
            for n, c in enumerate(chunks)}


class ExportChunks(unittest.TestCase):
    """The exporter's checks run on a small corpus (two files cut to 120 lines) so they take milliseconds; the one test on the real
    corpus and cache skips where the private vectors are absent."""

    @classmethod
    def setUpClass(cls):
        import shutil
        cls.tmp = tempfile.mkdtemp(prefix="efs-export-")
        for name in ("npnf2-08-basil", "npnf2-13-ephrem-aphrahat"):
            with open(os.path.join(ROOT, "data", "passages", name + ".jsonl"), encoding="utf-8") as src, \
                    open(os.path.join(cls.tmp, name + ".jsonl"), "w", encoding="utf-8") as out:
                out.writelines(line for _, line in zip(range(120), src))
        cls.passages, cls.chunks = corpus_chunks(cls.tmp)
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)

    def export(self, store):
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
            out = os.path.join(d, "v.ndjson")
            n = embed.export_chunks(out, passages_dir=self.tmp, store=store)
            with open(out, encoding="utf-8") as fh:
                return n, [json.loads(line) for line in fh]

    def test_the_real_corpus_has_the_documented_counts(self):
        passages, chunks = corpus_chunks()
        self.assertEqual((len(passages), len(chunks)), (37997, 26381))

    def test_rows_are_numbered_by_chunk_position_and_carry_the_author(self):
        n, rows = self.export(fake_store(self.chunks))
        self.assertEqual(n, len(self.chunks))
        self.assertGreater(n, 20)
        self.assertEqual([r["id"] for r in rows], ["c%d" % i for i in range(n)])
        self.assertEqual(set(rows[0]), {"id", "values", "metadata"})
        self.assertEqual(len(rows[0]["values"]), 128)
        for i in (0, n // 2, n - 1):
            self.assertEqual(rows[i]["metadata"], {"author": self.chunks[i]["author"]})
        self.assertTrue(all(len(r["id"].encode()) <= 64 and len(r["metadata"]["author"].encode()) <= 64 for r in rows))

    def fails(self, store, text):
        with self.assertRaises(embed.ExportError) as cm:
            self.export(store)
        self.assertIn(text, str(cm.exception))

    def test_a_missing_chunk_fails(self):
        store = fake_store(self.chunks)
        del store[("chunk", self.chunks[5]["id"])]
        self.fails(store, "missing: chunk 5")

    def test_an_extra_cached_chunk_fails(self):
        store = fake_store(self.chunks)
        store[("chunk", "not-in-the-corpus:p1")] = {"kind": "chunk", "id": "not-in-the-corpus:p1", "key": "x", "v": [0.0] * 128}
        self.fails(store, "extra: cached chunk not-in-the-corpus:p1")

    def test_a_stale_content_key_fails(self):
        store = fake_store(self.chunks)
        store[("chunk", self.chunks[7]["id"])]["key"] = "0" * 64
        self.fails(store, "stale content key: chunk 7")

    def test_a_wrong_size_vector_fails(self):
        store = fake_store(self.chunks)
        store[("chunk", self.chunks[9]["id"])]["v"] = [0.1] * 127
        self.fails(store, "bad vector: chunk 9")

    def test_the_old_passage_config_is_refused(self):
        with self.assertRaises(embed.ExportError):
            embed.export_chunks(os.devnull, cfg=LEGACY_768, store={}, passages_dir=self.tmp)

    def test_the_real_cache_exports_when_present(self):
        path = embed.store_path()
        if not os.path.exists(path):
            self.skipTest("no local vectors (CI)")
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(embed.export_chunks(os.path.join(d, "v.ndjson")), 26381)


class LegacyRollback(unittest.TestCase):
    """The rollback reloads efs-passages from the 768-dimension cache; it must still be possible without Workers AI."""

    def test_pilot_passages_are_all_in_the_768_cache_and_fit_vectorize_ids(self):
        path = embed.store_path(cfg=LEGACY_768)
        if not os.path.exists(path):
            self.skipTest("no local 768-dimension cache (CI)")
        passages = embed.legacy_passages()
        self.assertEqual(len(passages), 3554)
        have = embed.read_store(path)
        for p in passages:
            row = have.get(("passage", p["id"]))
            self.assertIsNotNone(row, p["id"])
            self.assertEqual(row["key"], text_key(doc_text(p, LEGACY_768), LEGACY_768), p["id"])
            self.assertLessEqual(len(p["id"].encode()), 64)

    def test_legacy_passages_are_the_pilot_volumes(self):
        from fsearch.embedding import PILOT
        self.assertEqual({p["source"] for p in embed.legacy_passages()}, set(PILOT))


if __name__ == "__main__":
    unittest.main()
