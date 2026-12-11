"""Semantic topic tags and search math, offline (reads data-private embeddings, no network).

Tag rule (fixed before it was evaluated; see docs/architecture.md 3b):
  vectors normalised to unit length in float64, score = cosine;
  a passage gets the semantic tag for a topic if its cosine is within the topic's top N
  (ties by passage id) AND at least FLOOR, the nearest-rank 99th percentile of all
  passage x topic cosines.

numpy is used when importable; a pure-Python fallback gives the same tags.

  python -m fsearch.semantic tag     writes data/tags/semantic.jsonl and semantic.meta.json
"""
import argparse
import json
import math
import os
import sys

from . import ROOT, utf8_stdout
from .embed import read_store, store_path
from .embedding import CONFIG
from .tag import load_passages, load_vocab

TOP_N = 40
PERCENTILE = 0.99
SOURCE = "semantic"


def normalise(v):
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v] if n else list(v)


def load_vectors(kind, ids=None, path=None):
    rows = read_store(path or store_path())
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


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["tag"])
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "tags", "semantic.jsonl"))
    args = ap.parse_args(argv)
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
    meta = {"model": CONFIG["model"], "dimensions": CONFIG["dimensions"], "top_n": TOP_N,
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
