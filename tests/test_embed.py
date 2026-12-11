import contextlib
import io
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from fsearch import ROOT, embed
from fsearch.embedding import CONFIG


def make_server(mode):
    calls = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            calls.append(len(body["texts"]))
            n = len(body["texts"]) - (1 if mode == "short" else 0)
            dims = CONFIG["dimensions"] - (1 if mode == "dims" else 0)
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
                                 limit=5, out_dir=out_dir, workers=2), calls
        finally:
            srv.shutdown()
            srv.server_close()

    def test_writes_vectors_and_resumes_without_calling_again(self):
        with tempfile.TemporaryDirectory() as d:
            usage, calls = self.run_embed("ok", d)
            self.assertGreater(usage["calls"], 0)
            rows = embed.read_store(embed.store_path(d))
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
            path = embed.store_path(d)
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
            cfg = dict(CONFIG, doc_template="doc: {title} // {text}")
            srv, calls = make_server("ok")
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    embed.run("http://127.0.0.1:%d" % srv.server_port, os.path.join(ROOT, "data", "passages"),
                              limit=5, out_dir=d, cfg=cfg, workers=1)
            finally:
                srv.shutdown()
            srv.server_close()
            self.assertEqual(sum(calls) >= 5, True)


if __name__ == "__main__":
    unittest.main()
