"""Offline outputs for the full corpus at the free-tier config (128 dimensions, chunks of up to 2,000 characters).

Reads the git-ignored vectors made by `python -m fsearch.embed run --dims 128 --chunk-max-chars 2000`
(and `--dims 128 --queries-only`). Writes:
  data/tags/semantic-full-128.jsonl + .meta.json   semantic topic tags for ALL passages (NOT the live data/tags/semantic.jsonl)
  docs/full-corpus-numbers.json                    chunk counts and stored-dimension arithmetic
  docs/full-corpus-spotcheck.md                    top 5 brute-force chunks for five queries (needs the helper for the query vectors)

Tag rule (docs/architecture.md 3b): a unit gets a topic if it is in the topic's top N AND at or above the 99th
percentile (nearest rank) of all unit x topic cosines, recomputed for this config. N = round(40 * passages / 3554),
the pilot's 40 scaled to the corpus size. Tags are given to chunks and applied to every passage in the chunk.

  python evals/full_corpus_128.py [--url http://127.0.0.1:8837] [--skip-spotcheck]
"""
import argparse
import json
import os
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from fsearch import utf8_stdout  # noqa: E402
from fsearch import semantic  # noqa: E402
from fsearch.chunk import build_chunks  # noqa: E402
from fsearch.embed import call_helper, store_path  # noqa: E402
from fsearch.embedding import query_text, study_config  # noqa: E402
from fsearch.tag import load_passages, load_vocab  # noqa: E402

CHUNK_CHARS, DIMS, PILOT_PASSAGES, PILOT_N = 2000, 128, 3554, 40
FREE_STORED = 5000000
QUERIES = ["how should parents raise children", "the soul after death", "Christ's two natures",
           "prayer of the heart", "the Eucharist as sacrifice"]


def main():
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8837")
    ap.add_argument("--skip-spotcheck", action="store_true")
    args = ap.parse_args()
    passages = load_passages(os.path.join(ROOT, "data", "passages"))
    chunks = build_chunks(passages, CHUNK_CHARS)
    cfg_c, cfg_q = study_config(DIMS, CHUNK_CHARS), study_config(DIMS)
    n_p, n_c = len(passages), len(chunks)
    assert sum(len(c["passage_ids"]) for c in chunks) == n_p
    vch = semantic.load_vectors("chunk", {c["id"] for c in chunks}, store_path(cfg=cfg_c))
    assert len(vch) == n_c, "chunk embeddings incomplete: %d of %d" % (len(vch), n_c)
    topics = load_vocab()
    tids = [t["id"] for t in topics]
    tv = semantic.load_vectors("topic", set(tids), store_path(cfg=cfg_q))
    assert len(tv) == len(tids)
    cids = [c["id"] for c in chunks]
    cmap = {c["id"]: c["passage_ids"] for c in chunks}

    # numbers
    sizes = [len(c["passage_ids"]) for c in chunks]
    nums = {"passages": n_p, "chunks": n_c, "chunks_per_passage": round(n_c / n_p, 4), "passages_per_chunk": round(n_p / n_c, 3),
            "single_passage_chunks": sum(1 for s in sizes if s == 1), "max_passages_in_chunk": max(sizes),
            "chunk_max_chars": CHUNK_CHARS, "dims": DIMS, "stored_dims": n_c * DIMS, "free_stored_dims": FREE_STORED,
            "stored_pct_of_free": round(100.0 * n_c * DIMS / FREE_STORED, 1),
            "max_chunk_id_bytes": max(len(c["id"].encode("utf-8")) for c in chunks),
            "pilot_768_stored_dims": PILOT_PASSAGES * 768,
            "if_768_per_passage_full_corpus_stored_dims": n_p * 768,
            "if_128_per_passage_full_corpus_stored_dims": n_p * 128}
    with open(os.path.join(ROOT, "docs", "full-corpus-numbers.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(nums, fh, indent=2)
        fh.write("\n")
    print(json.dumps(nums, indent=2))

    # tags
    top_n = int(round(PILOT_N * n_p / PILOT_PASSAGES))
    scores = semantic.score_matrix([tv[t] for t in tids], [vch[i] for i in cids])
    rows, floor = semantic.assign(scores, tids, cids, top_n=top_n)
    allv = sorted(x for r in scores for x in r)
    out = []
    chunk_tags = {}
    for r in rows:
        chunk_tags[r["topic"]] = chunk_tags.get(r["topic"], 0) + 1
        for pid in cmap[r["id"]]:
            out.append({"id": pid, "topic": r["topic"], "score": r["score"], "source": "semantic"})
    out.sort(key=lambda r: (r["topic"], -r["score"], r["id"]))
    path = os.path.join(ROOT, "data", "tags", "semantic-full-128.jsonl")
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        for r in out:
            fh.write(json.dumps(r, ensure_ascii=False, separators=(", ", ": ")) + "\n")
    per_topic = {t: 0 for t in tids}
    for r in out:
        per_topic[r["topic"]] += 1
    counts = sorted(per_topic.values())
    meta = {"model": cfg_c["model"], "dimensions": DIMS, "chunk_max_chars": CHUNK_CHARS, "top_n": top_n,
            "top_n_rule": "round(40 * passages / 3554), applied to chunks", "percentile": 0.99, "percentile_method": "nearest-rank",
            "floor": round(floor, 6), "pairs": len(allv), "chunks": n_c, "passages": n_p,
            "chunk_tags": len(rows), "passage_topic_tags": len(out), "topics": len(tids),
            "topics_with_tags": sum(1 for v in per_topic.values() if v), "topics_without_tags": sorted(t for t, v in per_topic.items() if not v),
            "passages_with_tags": len({r["id"] for r in out}),
            "tags_per_topic": {"min": counts[0], "median": statistics.median(counts), "max": counts[-1]},
            "chunk_tags_per_topic": {t: chunk_tags.get(t, 0) for t in tids},
            "median_score": round(allv[len(allv) // 2], 3), "max_score": round(allv[-1], 4)}
    with open(path[:-6] + ".meta.json", "w", encoding="utf-8", newline="\n") as fh:
        json.dump(meta, fh, indent=2)
        fh.write("\n")
    print(json.dumps({k: v for k, v in meta.items() if k != "chunk_tags_per_topic"}, indent=2))

    if args.skip_spotcheck:
        return 0
    qv = []
    for q in QUERIES:
        v = call_helper(args.url, [query_text(q, cfg_q)], DIMS)["embeddings"][0]
        qv.append(semantic.normalise([float(x) for x in v]))
    ranked = semantic.rank_queries(qv, cids, [vch[i] for i in cids], 5)
    by_id = {c["id"]: c for c in chunks}
    pby = {p["id"]: p for p in passages}
    L = ["# Full-corpus spot check (128 dimensions, merged chunks)", "",
         "Top 5 chunks by brute-force cosine over all %d chunks (%d passages), for five queries. Unreviewed: these are the raw ranks, nothing was tuned or filtered. A chunk is up to 2,000 characters of consecutive passages from one author, work and unit; the citation is its first passage, and the text is the first 100 characters of the chunk. Query vectors use the same `task: search result | query:` template as production." % (n_c, n_p), ""]
    for q, r in zip(QUERIES, ranked):
        L += ["## %s" % q, ""]
        for i, (cid, s) in enumerate(r, 1):
            c = by_id[cid]
            cit = pby[c["passage_ids"][0]]["citation"]
            extra = " (+%d passages)" % (len(c["passage_ids"]) - 1) if len(c["passage_ids"]) > 1 else ""
            txt = " ".join(c["text"].split())[:100]
            L.append("%d. %.3f  %s%s  \n   \"%s\"" % (i, s, cit, extra, txt))
        L.append("")
    with open(os.path.join(ROOT, "docs", "full-corpus-spotcheck.md"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(L))
    return 0


if __name__ == "__main__":
    sys.exit(main())
