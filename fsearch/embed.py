"""Build-time embedding of passages, topic queries and gold queries (needs the local helper).

The helper is tools/embedder (a tiny Worker run with `npx wrangler dev --port 8812` from that
folder). This script never runs in verify or CI. Vectors go to data-private/embeddings/ (git-ignored):

  data-private/embeddings/<model>-<dims>.jsonl   one line per text:
      {"kind": "passage"|"topic"|"gold", "id": ..., "key": sha256(model|dims|prefixed text), "v": [...]}

Resumable: a text whose id and key are already in the file is skipped. A changed template,
model or dimension count changes the key, so stale vectors are re-embedded, not reused.

  python -m fsearch.embed run [--url http://127.0.0.1:8812] [--limit N] [--dims 128] [--chunk-max-chars 2000] [--dry-run]
  python -m fsearch.embed export-ndjson --out FILE     passages only, for `wrangler vectorize insert`
  python -m fsearch.embed upload                       export, then `wrangler vectorize insert` (insert only: ids that
                                                       already exist are not overwritten; use upsert to change vectors)
"""
import argparse
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

from . import ROOT, utf8_stdout
from .chunk import build_chunks
from .embedding import CONFIG, batches_by_tokens, doc_text, est_tokens, model_slug, query_text, study_config, text_key, topic_query_text
from .miniyaml import parse_records
from .tag import load_passages, load_vocab

NEURONS_PER_MTOKEN = 154.0  # @cf/google/embeddinggemma-2, Cloudflare pricing page, Dec 2026
OUT_DIR = os.path.join(ROOT, "data-private", "embeddings")


_LOCK = threading.Lock()


def store_path(out_dir=OUT_DIR, cfg=None):
    return os.path.join(out_dir, model_slug(cfg) + ".jsonl")


def read_store(path):
    """Return {(kind, id): row}. A truncated last line (interrupted write) is ignored."""
    rows = {}
    if not os.path.exists(path):
        return rows
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            rows[(row["kind"], row["id"])] = row
    return rows


def wanted(passages, topics, gold, cfg=None, queries_only=False):
    """List of (kind, id, prefixed text) in a fixed order: topics, gold, then passages.
    A study config with chunk_max_chars embeds merged chunks (kind "chunk") instead of passages and leaves
    the query vectors to the unchunked store of the same size (queries do not depend on chunking)."""
    cfg = cfg or CONFIG
    if cfg.get("chunk_max_chars"):
        return [("chunk", c["id"], doc_text(c, cfg)) for c in build_chunks(passages, cfg["chunk_max_chars"])]
    out = [("topic", t["id"], topic_query_text(t, cfg)) for t in topics]
    out += [("gold", g["id"], query_text(g["query"], cfg)) for g in gold]
    if not queries_only:
        out += [("passage", p["id"], doc_text(p, cfg)) for p in passages]
    return out


def call_helper(url, texts, dims):
    body = json.dumps({"texts": texts, "dimensions": dims}).encode("utf-8")
    req = urllib.request.Request(url.rstrip("/") + "/embed", data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=400) as resp:
        return json.loads(resp.read().decode("utf-8"))


def embed_batch(url, texts, cfg, usage):
    """Embed one batch; on an error halve it and retry. Aborts on any count or dimension mismatch."""
    try:
        try:
            res = call_helper(url, texts, cfg["dimensions"])
        except urllib.error.HTTPError:
            raise
        except (TimeoutError, urllib.error.URLError, ConnectionError):  # a stalled call: one more try
            res = call_helper(url, texts, cfg["dimensions"])
    except urllib.error.HTTPError as e:
        if len(texts) > 1:
            mid = len(texts) // 2
            return embed_batch(url, texts[:mid], cfg, usage) + embed_batch(url, texts[mid:], cfg, usage)
        raise RuntimeError("helper refused a single text (HTTP %d): %s" % (e.code, e.read()[:200]))
    vecs = res["embeddings"]
    if len(vecs) != len(texts):
        raise RuntimeError("helper returned %d embeddings for %d texts" % (len(vecs), len(texts)))
    for v in vecs:
        if len(v) != cfg["dimensions"]:
            raise RuntimeError("expected %d dimensions, got %d" % (cfg["dimensions"], len(v)))
    with _LOCK:
        usage["tokens"] += res.get("tokens") or 0
        usage["calls"] += 1
    return vecs


class NeuronBudgetExceeded(RuntimeError):
    pass


def run(url, passages_dir, limit=None, out_dir=OUT_DIR, cfg=None, workers=1, dry_run=False,
        queries_only=False, max_neurons=None, log_path=None):
    cfg = cfg or CONFIG
    topics = load_vocab()
    with open(os.path.join(ROOT, "evals", "gold.yaml"), encoding="utf-8") as fh:
        gold = parse_records(fh.read())
    passages = load_passages(passages_dir)
    if limit:
        passages = passages[:limit]
    items = wanted(passages, topics, gold, cfg, queries_only)
    os.makedirs(out_dir, exist_ok=True)
    path = store_path(out_dir, cfg)
    have = read_store(path)
    todo = [(k, i, t) for k, i, t in items if have.get((k, i), {}).get("key") != text_key(t, cfg)]
    if dry_run:
        toks = sum(est_tokens(t, cfg) for _, _, t in todo)
        print("dry run: %d texts to embed, about %d tokens, about %.1f neurons" % (len(todo), toks, toks * NEURONS_PER_MTOKEN / 1e6))
        return {"tokens": 0, "calls": 0, "estimated_tokens": toks}
    print("%d texts wanted, %d already embedded, %d to do" % (len(items), len(items) - len(todo), len(todo)))
    usage = {"tokens": 0, "calls": 0}
    if os.path.exists(path) and os.path.getsize(path):
        with open(path, "rb+") as fh:  # an interrupted run can leave a half line; end it so new rows start clean
            fh.seek(-1, os.SEEK_END)
            if fh.read(1) != b"\n":
                fh.write(b"\n")
    groups = batches_by_tokens([t for _, _, t in todo], cfg=cfg)

    def log(line):
        if log_path:
            with open(log_path, "a", encoding="utf-8") as lf:
                lf.write(line + "\n")

    def job(group):
        chunk = [todo[g] for g in group]
        if max_neurons is not None and usage["tokens"] * NEURONS_PER_MTOKEN / 1e6 >= max_neurons:
            raise NeuronBudgetExceeded("neuron budget of %s reached; stopping (rerun resumes)" % max_neurons)
        local = {"tokens": 0, "calls": 0}
        vecs = embed_batch(url, [t for _, _, t in chunk], cfg, local)
        with _LOCK:
            usage["tokens"] += local["tokens"]
            usage["calls"] += local["calls"]
            log("%s batch texts=%d tokens=%d running_tokens=%d running_neurons=%.1f" % (
                time.strftime("%H:%M:%S"), len(chunk), local["tokens"], usage["tokens"],
                usage["tokens"] * NEURONS_PER_MTOKEN / 1e6))
        return chunk, vecs

    with open(path, "a", encoding="utf-8", newline="\n") as fh, ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [pool.submit(job, g) for g in groups]
        for fut in as_completed(futures):
            try:
                chunk, vecs = fut.result()  # any failure aborts the run; finished batches are already saved
            except Exception:
                pool.shutdown(wait=False, cancel_futures=True)
                raise
            for (kind, ident, text), v in zip(chunk, vecs):
                fh.write(json.dumps({"kind": kind, "id": ident, "key": text_key(text, cfg), "v": v}, separators=(",", ":")) + "\n")
            fh.flush()
            print("  call %d: %d texts, %d tokens so far" % (usage["calls"], len(chunk), usage["tokens"]), flush=True)
    neurons = usage["tokens"] * NEURONS_PER_MTOKEN / 1e6
    print("done: %d calls, %d tokens, about %.1f neurons" % (usage["calls"], usage["tokens"], neurons))
    log = os.path.join(out_dir, "usage.jsonl")
    with open(log, "a", encoding="utf-8") as fh:
        fh.write(json.dumps({"calls": usage["calls"], "tokens": usage["tokens"], "neurons": round(neurons, 2)}) + "\n")
    return usage


def export_ndjson(out_file, out_dir=OUT_DIR, cfg=None, ids=None):
    cfg = cfg or CONFIG
    rows = read_store(store_path(out_dir, cfg))
    n = 0
    with open(out_file, "w", encoding="utf-8", newline="\n") as fh:
        for (kind, ident), row in rows.items():
            if kind == "passage" and (ids is None or ident in ids):  # only passages go into the index
                fh.write(json.dumps({"id": ident, "values": row["v"]}, separators=(",", ":")) + "\n")
                n += 1
    print("wrote %d passage vectors to %s" % (n, out_file))
    return n


def wrangler(*args, **kw):
    """Run the project-local wrangler without going through npx/cmd (argument length limits on Windows)."""
    import subprocess
    cmd = ["node", os.path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js")] + list(args)
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", **kw)


def upload(out_dir=OUT_DIR, cfg=None):
    cfg = cfg or CONFIG
    passages = load_passages(os.path.join(ROOT, "data", "passages"))
    have = read_store(store_path(out_dir, cfg))
    missing = [p["id"] for p in passages if ("passage", p["id"]) not in have or
               have[("passage", p["id"])]["key"] != text_key(doc_text(p, cfg), cfg)]
    if missing:
        print("%d passages are not embedded with the current templates; run `run` first" % len(missing))
        return 1
    too_long = [p["id"] for p in passages if len(p["id"].encode("utf-8")) > 64]
    if too_long:
        print("ids over 64 bytes (Vectorize limit):", too_long[:3])
        return 1
    path = os.path.join(out_dir, "vectors.ndjson")
    export_ndjson(path, out_dir, cfg, ids={p["id"] for p in passages})
    res = wrangler("vectorize", "insert", cfg["index"], "--file", path, "--batch-size", "500")
    print(res.stdout[-1500:], res.stderr[-1500:])
    return res.returncode


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--url", default="http://127.0.0.1:8812")
    r.add_argument("--passages", default=os.path.join(ROOT, "data", "passages"))
    r.add_argument("--limit", type=int)
    r.add_argument("--workers", type=int, default=4)
    r.add_argument("--dims", type=int, help="free-tier study: embed at this size (128, 256, 512, 768); cached in its own file")
    r.add_argument("--chunk-max-chars", type=int, help="free-tier study: embed merged chunks of up to this many characters")
    r.add_argument("--queries-only", action="store_true", help="embed only the topic and gold queries")
    r.add_argument("--max-neurons", type=float, help="hard stop once this many neurons are used in this run")
    r.add_argument("--log", help="append a line per batch (tokens, running total) to this file")
    r.add_argument("--dry-run", action="store_true", help="count texts and estimate neurons, call nothing")
    e = sub.add_parser("export-ndjson")
    e.add_argument("--out", required=True)
    sub.add_parser("upload")
    args = ap.parse_args(argv)
    if args.cmd == "run":
        cfg = study_config(args.dims or CONFIG["dimensions"], args.chunk_max_chars) if (args.dims or args.chunk_max_chars) else None
        run(args.url, args.passages, args.limit, cfg=cfg, workers=args.workers, dry_run=args.dry_run,
            queries_only=args.queries_only, max_neurons=args.max_neurons, log_path=args.log)
    elif args.cmd == "upload":
        return upload()
    else:
        export_ndjson(args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
