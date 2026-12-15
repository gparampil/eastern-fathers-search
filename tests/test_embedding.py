import json
import os
import shutil
import subprocess
import unittest

from fsearch import embedding as emb
from fsearch import ROOT

PASSAGE = {"author_short": "Basil", "work": "On the Holy Spirit", "unit": "Chapter 1",
           "unit_title": "Prefatory remarks.", "text": "Your desire  for\ninformation, my {text} {title} brother."}
SAMPLES = ["how should parents raise children", "  spaced\t out \n query ", "Hexæmeron   and {query} braces", "naïve   café"]


class Templates(unittest.TestCase):
    def test_doc_text_uses_title_prefix(self):
        s = emb.doc_text(PASSAGE)
        self.assertTrue(s.startswith("title: Basil, On the Holy Spirit, Prefatory remarks. | text: Your desire for information"))
        self.assertIn("{text} {title}", s)  # braces in the passage stay literal

    def test_title_falls_back_to_unit(self):
        p = dict(PASSAGE, unit_title="")
        self.assertIn("Basil, On the Holy Spirit, Chapter 1 |", emb.doc_text(p))

    def test_query_text(self):
        self.assertEqual(emb.query_text("  a   b "), "task: search result | query: a b")

    def test_key_changes_with_text_and_dims(self):
        a = emb.text_key("x")
        self.assertNotEqual(a, emb.text_key("y"))
        self.assertNotEqual(a, emb.text_key("x", dict(emb.CONFIG, dimensions=512)))

    def test_wrangler_toml_names_the_same_index_as_embedding_json(self):
        toml = open(os.path.join(ROOT, "wrangler.toml"), encoding="utf-8").read()
        self.assertIn('index_name = "%s"' % emb.CONFIG["index"], toml)

    def test_helper_worker_reads_the_shared_config(self):
        src = open(os.path.join(ROOT, "tools", "embedder", "worker.js"), encoding="utf-8").read()
        self.assertIn("embedding.json", src)
        self.assertNotIn("embeddinggemma", src)

    def test_config_is_the_documented_model(self):
        self.assertEqual(emb.CONFIG["model"], "@cf/google/embeddinggemma-2")
        self.assertEqual(emb.CONFIG["dimensions"], 128)
        self.assertEqual(emb.CONFIG["index"], "efs-chunks-128")
        self.assertEqual(emb.CONFIG["chunk_max_chars"], 2000)
        self.assertEqual(emb.LEGACY_768["dimensions"], 768)  # the rollback and the pilot evals
        self.assertEqual(emb.LEGACY_768["index"], "efs-passages")
        self.assertNotIn("chunk_max_chars", emb.LEGACY_768)


class Batching(unittest.TestCase):
    def test_batches_respect_token_budget_and_order(self):
        texts = ["a" * 700] * 10 + ["b" * 100]  # 200 tokens each at 3.5 chars/token
        groups = emb.batches_by_tokens(texts, budget=650)
        self.assertEqual([i for g in groups for i in g], list(range(11)))
        for g in groups:
            self.assertLessEqual(sum(emb.est_tokens(texts[i]) for i in g), 650)
        self.assertEqual(len(groups[0]), 3)

    def test_oversize_text_goes_alone(self):
        groups = emb.batches_by_tokens(["a" * 100, "b" * 50000, "c" * 100], budget=1000)
        self.assertEqual(groups, [[0], [1], [2]])

    def test_max_items(self):
        groups = emb.batches_by_tokens(["a"] * 10, budget=10 ** 6, max_items=4)
        self.assertEqual([len(g) for g in groups], [4, 4, 2])

    def test_real_passages_fit_budget(self):
        from fsearch.tag import load_passages
        texts = [emb.doc_text(p) for p in load_passages(os.path.join(ROOT, "data", "passages"))]
        for g in emb.batches_by_tokens(texts):
            total = sum(emb.est_tokens(texts[i]) for i in g)
            self.assertTrue(total <= emb.CONFIG["tokens_per_call"] or len(g) == 1)


@unittest.skipUnless(shutil.which("node"), "node not installed")
class JsParity(unittest.TestCase):
    def test_python_and_js_build_identical_strings(self):
        script = ("import('./functions/_lib/embedding.js').then(m=>{const s=JSON.parse(process.argv[1]);"
                  "console.log(JSON.stringify({q:s.q.map(x=>m.queryText(x)),d:m.docText(s.t,s.x)}))})")
        samples = {"q": SAMPLES, "t": "Basil, On the Holy Spirit, Prefatory remarks.", "x": PASSAGE["text"]}
        out = subprocess.run(["node", "-e", script, json.dumps(samples)], capture_output=True, text=True,
                             encoding="utf-8", cwd=ROOT, check=True).stdout
        got = json.loads(out)
        self.assertEqual(got["q"], [emb.query_text(x) for x in SAMPLES])
        self.assertEqual(got["d"], emb.doc_text(PASSAGE))
        self.assertEqual(got["d"].split(" | text: ")[0], "title: Basil, On the Holy Spirit, Prefatory remarks.")


if __name__ == "__main__":
    unittest.main()
