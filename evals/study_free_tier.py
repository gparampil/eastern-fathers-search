"""Free-tier configuration study: 768 dimensions against 128 dimensions, with and without merged chunks.

Offline, brute force, reads the git-ignored vectors in data-private/embeddings (made with
`python -m fsearch.embed run --dims 128 [--chunk-max-chars 2000]`). Same gold set and metric as
evals/run.py (macro recall@10). Does not touch data/tags or evals/results-semantic.json.

  python evals/study_free_tier.py            print the tables, write evals/results-free-tier.json
                                             (study tag counts are reported there; no tag file is written)
"""
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from fsearch import utf8_stdout  # noqa: E402
from fsearch import semantic  # noqa: E402
from fsearch.chunk import build_chunks  # noqa: E402
from fsearch.embedding import LEGACY_768 as CONFIG, study_config  # noqa: E402
from fsearch.embed import store_path  # noqa: E402
from fsearch.fuse import SEMANTIC_TOP, rrf  # noqa: E402
from fsearch.search import Index  # noqa: E402
from fsearch.tag import load_passages, load_vocab  # noqa: E402

spec = importlib.util.spec_from_file_location("evals_run", os.path.join(HERE, "run.py"))
evrun = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evrun)

CHUNK_CHARS = 2000
FULL_PASSAGES = 40000
SEARCHES_PER_DAY = 1000
FREE_STORED = 5000000
FREE_QUERIED = 30000000
MONTH = 30


def cfgs():
    return {"768": CONFIG, "128": study_config(128), "128+chunks": study_config(128, CHUNK_CHARS)}


def rank_passages(cfg_name, qv, passages, chunks, vecs, order="doc", top=SEMANTIC_TOP):
    """Top `top` passage ids for each query vector. Chunk configs rank chunks (Vectorize topK is 100 vectors),
    then expand each chunk to its passages: order="doc" is document order (all a chunk-only index can do),
    order="oracle" ranks them by their own 128-dim cosine (needs passage vectors the free tier cannot hold)."""
    if cfg_name != "128+chunks":
        ids = [p["id"] for p in passages]
        return [[pid for pid, _ in r] for r in semantic.rank_queries(qv, ids, [vecs["passage"][i] for i in ids], top)]
    cids = [c["id"] for c in chunks]
    by_id = {c["id"]: c for c in chunks}
    out = []
    ranked = semantic.rank_queries(qv, cids, [vecs["chunk"][i] for i in cids], 100)  # topK 100 chunks
    for q, r in zip(qv, ranked):
        ids = []
        for cid, _ in r:
            pids = by_id[cid]["passage_ids"]
            if order == "oracle":
                pids = sorted(pids, key=lambda i: (-sum(a * b for a, b in zip(q, vecs["passage128"][i])), i))
            ids.extend(pids)
        out.append(ids if top is None else ids[:top])
    return out


def eval_ranking(gold, ix, sem_lists):
    pos = {pid: n for n, pid in enumerate(ix.store["id"])}
    sem_r, hyb_r = [], []
    for q, sem in zip(gold, sem_lists):
        kw = ix.search(q["query"])
        fused = [ix.passage_id(n) for n in rrf([kw, [pos[i] for i in sem]])]
        sem_r.append(evrun.recall(q["expected"], sem))
        hyb_r.append(evrun.recall(q["expected"], fused))
    return sem_r, hyb_r


def tags_for(topic_vecs, unit_ids, unit_vecs, tids):
    scores = semantic.score_matrix([topic_vecs[t] for t in tids], [unit_vecs[i] for i in unit_ids])
    return semantic.assign(scores, tids, unit_ids)


def main():
    utf8_stdout()
    passages = load_passages(os.path.join(ROOT, "data", "passages"))
    pids = [p["id"] for p in passages]
    chunks = build_chunks(passages, CHUNK_CHARS)
    gold = evrun.load_gold(os.path.join(HERE, "gold.yaml"))
    topics = load_vocab()
    tids = [t["id"] for t in topics]
    ix = Index()  # the pilot volumes: build/eval
    C = cfgs()
    v768, v128, vch = (semantic.load_vectors("passage", set(pids), store_path(cfg=C["768"])),
                       semantic.load_vectors("passage", set(pids), store_path(cfg=C["128"])),
                       semantic.load_vectors("chunk", {c["id"] for c in chunks}, store_path(cfg=C["128+chunks"])))
    assert len(v768) == len(v128) == len(pids) and len(vch) == len(chunks), "embeddings missing; run fsearch.embed first"
    q = {}
    for name, cfg in (("768", C["768"]), ("128", C["128"])):
        path = store_path(cfg=cfg)
        q[name] = {"gold": semantic.load_vectors("gold", {g["id"] for g in gold}, path),
                   "topic": semantic.load_vectors("topic", set(tids), path)}
        assert len(q[name]["gold"]) == len(gold) and len(q[name]["topic"]) == len(tids)
    q["128+chunks"] = q["128"]  # query vectors do not depend on chunking
    vecs = {"768": {"passage": v768}, "128": {"passage": v128}, "128+chunks": {"chunk": vch, "passage128": v128}}

    results, lists = {}, {}
    plan = [("768", "768", "doc"), ("128", "128", "doc"), ("128+chunks", "128+chunks", "doc"), ("128+chunks (oracle order)", "128+chunks", "oracle")]
    per_query = {}
    for label, name, order in plan:
        qv = [q[name]["gold"][g["id"]] for g in gold]
        sem = rank_passages(name, qv, passages, chunks, vecs[name], order)
        s, h = eval_ranking(gold, ix, sem)
        entry = {"semantic": round(sum(s) / len(s), 4), "hybrid": round(sum(h) / len(h), 4)}
        if name == "128+chunks":  # hybrid with the whole expansion of the top 100 chunks, not cut to 100 passages
            full = rank_passages(name, qv, passages, chunks, vecs[name], order, top=None)
            _, hf = eval_ranking(gold, ix, full)
            entry["hybrid_untruncated"] = round(sum(hf) / len(hf), 4)
            entry["avg_passages_in_semantic_list"] = round(sum(len(x) for x in full) / len(full), 1)
        results[label] = entry
        per_query[label] = {g["id"]: {"semantic": round(a, 3), "hybrid": round(b, 3)} for g, a, b in zip(gold, s, h)}
    kw = [evrun.recall(g["expected"], [ix.passage_id(n) for n in ix.search(g["query"])]) for g in gold]
    results["keyword only"] = {"semantic": None, "hybrid": round(sum(kw) / len(kw), 4)}

    # resources
    n, m = len(passages), len(chunks)
    ratio = m / n
    res = {"pilot_passages": n, "pilot_chunks": m, "chunks_per_passage": round(ratio, 4),
           "avg_passages_per_chunk": round(n / m, 3), "chunk_max_chars": CHUNK_CHARS}
    calls = SEARCHES_PER_DAY * MONTH
    rows = {}
    for label, dims, vp, vf in (("768", 768, n, FULL_PASSAGES), ("128", 128, n, FULL_PASSAGES),
                                ("128+chunks", 128, m, int(round(FULL_PASSAGES * ratio)))):
        rows[label] = {
            "dims": dims, "pilot_vectors": vp, "pilot_stored_dims": vp * dims, "pilot_queried_dims_month": (calls + vp) * dims,
            "full_vectors": vf, "full_stored_dims": vf * dims, "full_queried_dims_month": (calls + vf) * dims,
            "full_stored_pct_of_free": round(100.0 * vf * dims / FREE_STORED, 1),
            "full_queried_pct_of_free": round(100.0 * (calls + vf) * dims / FREE_QUERIED, 1),
            "pilot_stored_pct_of_free": round(100.0 * vp * dims / FREE_STORED, 1),
            "pilot_queried_pct_of_free": round(100.0 * (calls + vp) * dims / FREE_QUERIED, 1)}
    res["by_config"] = rows
    res["assumptions"] = {"full_corpus_passages": FULL_PASSAGES, "searches_per_day": SEARCHES_PER_DAY, "days_per_month": MONTH,
                          "free_stored_dims": FREE_STORED, "free_queried_dims_per_month": FREE_QUERIED,
                          "queried_dims_formula": "(queries + stored vectors) * dimensions, Cloudflare Vectorize pricing page"}

    # topic tags, same fixed rule (top 40 per topic AND global 99th percentile floor, recomputed per config)
    base_rows = semantic.read_semantic(os.path.join(ROOT, "data", "tags", "semantic.jsonl"))
    base = {(r["id"], r["topic"]) for r in base_rows}
    tagres = {}
    for label, name in (("768 (recomputed)", "768"), ("128", "128"), ("128+chunks", "128+chunks")):
        if name == "128+chunks":
            rws, floor = tags_for(q[name]["topic"], [c["id"] for c in chunks], vch, tids)
            cmap = {c["id"]: c["passage_ids"] for c in chunks}
            pairs = {(pid, r["topic"]) for r in rws for pid in cmap[r["id"]]}
            unit_tags = len(rws)
        else:
            rws, floor = tags_for(q[name]["topic"], pids, vecs[name]["passage"], tids)
            pairs = {(r["id"], r["topic"]) for r in rws}
            unit_tags = len(rws)
        inter = len(pairs & base)
        tagres[label] = {"floor": round(floor, 4), "tags_on_units": unit_tags, "passage_topic_pairs": len(pairs),
                         "passages_tagged": len({p for p, _ in pairs}), "topics_with_tags": len({t for _, t in pairs}),
                         "overlap_with_committed_768": inter,
                         "share_of_committed_kept": round(inter / len(base), 3) if base else None,
                         "share_of_new_in_committed": round(inter / len(pairs), 3) if pairs else None,
                         "jaccard": round(inter / len(pairs | base), 3) if (pairs | base) else None}
    out = {"note": evrun.NOTE, "n_queries": len(gold), "k": evrun.K, "macro_recall_at_10": results,
           "resources": res, "tags": {"committed_768_tags": len(base), "by_config": tagres}, "per_query": per_query}
    with open(os.path.join(HERE, "results-free-tier.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(out, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(json.dumps({k: out[k] for k in ("macro_recall_at_10", "resources", "tags")}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
