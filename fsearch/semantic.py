"""Semantic topic tags and search math, offline (reads data-private embeddings, no network).

Tag rule (fixed before it was evaluated; see docs/architecture.md 3b):
  vectors normalised to unit length in float64, score = cosine;
  a passage gets the semantic tag for a topic if its cosine is within the topic's top N
  (ties by passage id) AND at least FLOOR, the nearest-rank 99th percentile of all
  passage x topic cosines.

numpy is used when importable; a pure-Python fallback gives the same tags.

  python -m fsearch.semantic tag           pilot-era tags (768 dims, per passage): data/tags/semantic.jsonl and semantic.meta.json
  python -m fsearch.semantic chunk-tags    the site's topic tags: top 40 chunks per topic at 128 dims, written to
                                           data/tags/semantic-chunks.jsonl and .meta.json (needs data-private vectors)
  python -m fsearch.semantic check-chunks  checks the committed file against the committed passages; needs nothing private

Chunk tags. For each topic, the 40 chunks with the highest cosine to the topic query vector (128 dimensions,
float64, ties by chunk number). There is no floor: cosines are not comparable across topics (a global floor left
`scripture` with one tag), and 40 of 26,381 chunks is already strict. A row is {topic, n, id, score}: n is the chunk
number from fsearch.chunk.corpus_chunks() and id the id of its first passage, so a renumbering is caught.
"""
import argparse
import json
import math
import os
import sys

from . import ROOT, utf8_stdout
from .embed import read_store, store_path
from .chunk import corpus_chunks
from .embedding import CONFIG, LEGACY_768, doc_text, study_config, text_key, topic_query_text
from .tag import load_passages, load_vocab

TOP_N = 40
PERCENTILE = 0.99
SOURCE = "semantic"


def normalise(v):
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v] if n else list(v)


def load_vectors(kind, ids=None, path=None):
    rows = read_store(path or store_path(cfg=LEGACY_768))
    out = {}
    for (k, ident), row in rows.items():
        if k == kind and (ids is None or ident in ids):
            out[ident] = normalise([float(x) for x in row["v"]])
    return out


def score_matrix(topic_vecs, passage_vecs):
    """rows = topics, cols = passages; returns a list of lists of floats (cosines)."""
    try:
        import numpy as np
        t = np.array(topic_vecs, dtype=np.float64)
        p = np.array(passage_vecs, dtype=np.float64)
        return (t @ p.T).tolist()
    except ImportError:
        return [[sum(a * b for a, b in zip(tv, pv)) for pv in passage_vecs] for tv in topic_vecs]


def nearest_rank(values, q):
    s = sorted(values)
    return s[max(0, int(math.ceil(q * len(s))) - 1)]


def assign(scores, topic_ids, passage_ids, top_n=TOP_N, percentile=PERCENTILE):
    """scores[t][p] -> (rows, floor). rows sorted by topic, -score, passage id."""
    floor = nearest_rank([x for row in scores for x in row], percentile)
    rows = []
    for ti, tid in enumerate(topic_ids):
        order = sorted(range(len(passage_ids)), key=lambda pi: (-scores[ti][pi], passage_ids[pi]))
        for pi in order[:top_n]:
            if scores[ti][pi] >= floor:
                rows.append({"id": passage_ids[pi], "topic": tid, "score": round(scores[ti][pi], 3), "source": SOURCE})
    rows.sort(key=lambda r: (r["topic"], -r["score"], r["id"]))
    return rows, floor


def rank_queries(query_vecs, passage_ids, passage_vecs, k=100):
    """Brute-force cosine ranking for each query vector: top k passage ids, ties by id."""
    scores = score_matrix(query_vecs, passage_vecs)
    out = []
    for row in scores:
        order = sorted(range(len(passage_ids)), key=lambda i: (-row[i], passage_ids[i]))
        out.append([(passage_ids[i], row[i]) for i in order[:k]])
    return out


def read_semantic(path):
    rows = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            rows = [json.loads(line) for line in fh if line.strip()]
    return rows


CHUNK_TAGS_PATH = os.path.join(ROOT, "data", "tags", "semantic-chunks.jsonl")
CHUNK_TOP_N = 40


def validate_chunk_tags(rows, chunks, topic_ids, top_n=CHUNK_TOP_N):
    """Problems (a list of strings, empty when fine) in rows of {topic, n, id, score} against the current chunk list."""
    errors, per = [], {}
    known = set(topic_ids)
    for i, r in enumerate(rows):
        where = "row %d" % (i + 1)
        if not isinstance(r, dict) or set(r) != {"topic", "n", "id", "score"}:
            errors.append("%s: needs exactly topic, n, id, score" % where)
            continue
        if r["topic"] not in known:
            errors.append("%s: unknown topic %r" % (where, r["topic"]))
            continue
        n = r["n"]
        if not isinstance(n, int) or isinstance(n, bool) or not 0 <= n < len(chunks):
            errors.append("%s: chunk number %r out of range 0..%d" % (where, n, len(chunks) - 1))
            continue
        if r["id"] != chunks[n]["passage_ids"][0]:
            errors.append("%s: chunk %d starts with %r, the file says %r (stale numbering?)"
                          % (where, n, chunks[n]["passage_ids"][0], r["id"]))
        if not isinstance(r["score"], (int, float)) or not -1 <= r["score"] <= 1:
            errors.append("%s: bad score %r" % (where, r["score"]))
        per.setdefault(r["topic"], []).append(r)
    for tid in topic_ids:
        got = per.get(tid, [])
        if len(got) != top_n:
            errors.append("topic %s has %d rows, expected %d" % (tid, len(got), top_n))
        if len({r["n"] for r in got}) != len(got):
            errors.append("topic %s lists a chunk twice" % tid)
        scores = [r["score"] for r in got]
        if scores != sorted(scores, reverse=True):
            errors.append("topic %s is not best first" % tid)
    return errors


def read_chunk_tags(path=CHUNK_TAGS_PATH):
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def load_chunk_tags(chunks, topic_ids, path=CHUNK_TAGS_PATH):
    """{topic id: [chunk number, ...] best first}; raises ValueError if the file does not match the chunk list."""
    rows = read_chunk_tags(path)
    errors = validate_chunk_tags(rows, chunks, topic_ids)
    if errors:
        raise ValueError("%s does not match the corpus: %s (and %d more)" % (path, errors[0], len(errors) - 1))
    out = {t: [] for t in topic_ids}
    for r in rows:
        out[r["topic"]].append(r["n"])
    return out


def chunk_tag_rows(topic_ids, topic_vecs, chunk_vecs, chunks, top_n=CHUNK_TOP_N):
    """Top top_n chunks per topic by cosine, best first, ties by chunk number. No floor."""
    scores = score_matrix(topic_vecs, chunk_vecs)
    rows = []
    for ti, tid in enumerate(topic_ids):
        order = sorted(range(len(chunks)), key=lambda ci: (-scores[ti][ci], ci))[:top_n]
        for ci in order:
            rows.append({"topic": tid, "n": ci, "id": chunks[ci]["passage_ids"][0], "score": round(scores[ti][ci], 4)})
    return rows


def run_chunk_tags(out=CHUNK_TAGS_PATH):
    topics = load_vocab()
    _, chunks = corpus_chunks()
    cfg_c = CONFIG
    cfg_q = study_config(CONFIG["dimensions"])
    cstore = read_store(store_path(cfg=cfg_c))
    qstore = read_store(store_path(cfg=cfg_q))
    bad = []
    cvecs = []
    for n, c in enumerate(chunks):
        row = cstore.get(("chunk", c["id"]))
        if row is None or row["key"] != text_key(doc_text(c, cfg_c), cfg_c):
            bad.append("chunk %d" % n)
        else:
            cvecs.append(normalise([float(x) for x in row["v"]]))
    tvecs = []
    for t in topics:
        row = qstore.get(("topic", t["id"]))
        if row is None or row["key"] != text_key(topic_query_text(t, cfg_q), cfg_q):
            bad.append("topic %s" % t["id"])
        else:
            tvecs.append(normalise([float(x) for x in row["v"]]))
    if bad:
        print("missing or stale vectors for %d texts (first: %s); run `python -m fsearch.embed run` first" % (len(bad), ", ".join(bad[:3])))
        return 1
    tids = [t["id"] for t in topics]
    rows = chunk_tag_rows(tids, tvecs, cvecs, chunks)
    errors = validate_chunk_tags(rows, chunks, tids)
    if errors:
        print("\n".join(errors[:10]))
        return 1
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(r) + "\n")
    by_topic = {}
    for r in rows:
        by_topic.setdefault(r["topic"], []).append(r["score"])
    meta = {"model": CONFIG["model"], "dimensions": CONFIG["dimensions"], "chunk_max_chars": CONFIG["chunk_max_chars"],
            "rule": "per topic, the top_n chunks by cosine (float64, unit-length vectors), ties by chunk number; no global floor",
            "top_n": CHUNK_TOP_N, "floor": None,
            "floor_note": "None on purpose: cosines are not comparable across topics (the 99th-percentile floor left `scripture` with one tag), and 40 of the chunks is already strict.",
            "chunks": len(chunks), "topics": len(tids), "rows": len(rows),
            "best_score": round(max(max(v) for v in by_topic.values()), 4),
            "lowest_kept_score_by_topic": {t: min(v) for t, v in sorted(by_topic.items())}}
    with open(os.path.splitext(out)[0] + ".meta.json", "w", encoding="utf-8", newline="\n") as fh:
        json.dump(meta, fh, indent=2)
        fh.write("\n")
    print("wrote %d rows for %d topics to %s" % (len(rows), len(tids), out))
    return 0


def check_chunk_tags():
    _, chunks = corpus_chunks()
    errors = validate_chunk_tags(read_chunk_tags(), chunks, [t["id"] for t in load_vocab()])
    for e in errors[:20]:
        print("INVALID", e)
    print("%d errors" % len(errors))
    return 1 if errors else 0


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["tag", "chunk-tags", "check-chunks"])
    ap.add_argument("--out", default=None)
    args = ap.parse_args(argv)
    if args.cmd == "chunk-tags":
        return run_chunk_tags(args.out or CHUNK_TAGS_PATH)
    if args.cmd == "check-chunks":
        return check_chunk_tags()
    args.out = args.out or os.path.join(ROOT, "data", "tags", "semantic.jsonl")
    topics = load_vocab()
    passages = load_passages(os.path.join(ROOT, "data", "passages"))
    pids = [p["id"] for p in passages]
    pv = load_vectors("passage", set(pids))
    tv = load_vectors("topic", {t["id"] for t in topics})
    missing = [i for i in pids if i not in pv] + [t["id"] for t in topics if t["id"] not in tv]
    if missing:
        print("missing vectors for %d texts; run `python -m fsearch.embed run` first" % len(missing))
        return 1
    tids = [t["id"] for t in topics]
    scores = score_matrix([tv[t] for t in tids], [pv[i] for i in pids])
    rows, floor = assign(scores, tids, pids)
    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(r) + "\n")
    allv = sorted(x for row in scores for x in row)
    meta = {"model": LEGACY_768["model"], "dimensions": LEGACY_768["dimensions"], "top_n": TOP_N,
            "percentile": PERCENTILE, "percentile_method": "nearest-rank", "floor": round(floor, 6),
            "pairs": len(allv), "tags": len(rows),
            "topics_with_tags": len({r["topic"] for r in rows}), "topics": len(tids),
            "passages_with_tags": len({r["id"] for r in rows}), "passages": len(pids),
            "median_score": round(allv[len(allv) // 2], 4), "max_score": round(allv[-1], 4)}
    with open(os.path.join(os.path.dirname(args.out), "semantic.meta.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(meta, fh, indent=2)
        fh.write("\n")
    print(json.dumps(meta, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
