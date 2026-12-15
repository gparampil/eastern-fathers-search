"""Recall@10 for keyword search, the topic filter, semantic search and fusion, over evals/gold.yaml.

Covers the three pilot volumes only (fsearch.index.PILOT), whatever the site serves: gold.yaml and baseline.json
were written for them. It reads committed data (data/passages, data/tags) and the word index and passage store that
`python -m fsearch.index --eval` builds into build/eval (git-ignored, outside site/); it builds them itself when absent.
The semantic and hybrid modes also need the 768-dim passage vectors in data-private/embeddings (git-ignored); when
those are absent (CI, Cloudflare build) the two modes are skipped, not failed.
  python evals/run.py            print the tables
  python evals/run.py --check    also fail if the four v1 macro averages drop below
                                 evals/baseline.json (minus a small tolerance)
  python evals/run.py --write-baseline
  python evals/run.py --write-semantic   write evals/results-semantic.json (local runs only)

Modes. v1, keyword tags only (baseline.json): kw, topic, topic_cov, both.
New: semantic (brute-force cosine of the query vector against every passage vector, top 10),
hybrid (Reciprocal Rank Fusion of the keyword ranking and the top 100 semantic hits, top 10),
u_topic, u_topic_cov, u_both (the same three topic modes over the union of keyword and semantic tags).
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from fsearch import utf8_stdout  # noqa: E402
from fsearch.miniyaml import parse_records  # noqa: E402
from fsearch.search import Index  # noqa: E402
from fsearch.embedding import LEGACY_768  # noqa: E402
from fsearch.fuse import SEMANTIC_TOP, rrf  # noqa: E402

K = 10
TOLERANCE = 0.02


def recall(expected, ranked, k=K):
    if not expected:
        return 0.0
    return len(set(expected) & set(ranked[:k])) / float(len(expected))


def load_gold(path):
    with open(path, encoding="utf-8") as fh:
        return parse_records(fh.read())


def verify_gold(gold, ix):
    """Every expected id must exist and contain its cue."""
    problems = []
    ids = {pid: n for n, pid in enumerate(ix.store["id"])}
    for q in gold:
        exp, cues = q["expected"], q.get("cues", [])
        if len(cues) != len(exp):
            problems.append("%s: %d expected ids but %d cues" % (q["id"], len(exp), len(cues)))
            continue
        for pid, cue in zip(exp, cues):
            if pid not in ids:
                problems.append("%s: unknown passage id %s" % (q["id"], pid))
            elif cue.lower() not in ix.store["text"][ids[pid]].lower():
                problems.append("%s: %s does not contain %r" % (q["id"], pid, cue))
    return problems


def evaluate(gold, ix):
    rows = []
    for q in gold:
        ids = [ix.passage_id(n) for n in ix.search(q["query"])]
        # the four v1 modes read the keyword tags only, so baseline.json stays comparable
        topic_all = [ix.passage_id(n) for n in ix.topic_list(q["topic"], "keyword")]
        combined = [ix.passage_id(n) for n in ix.search(q["query"], topic=q["topic"], topic_source="keyword")]
        union_all = [ix.passage_id(n) for n in ix.topic_list(q["topic"], "union")]
        union_both = [ix.passage_id(n) for n in ix.search(q["query"], topic=q["topic"], topic_source="union")]
        rows.append({
            "id": q["id"], "query": q["query"], "n": len(q["expected"]),
            "kw": recall(q["expected"], ids),
            "topic": recall(q["expected"], topic_all),
            "topic_cov": recall(q["expected"], topic_all, k=len(topic_all) or 1),
            "both": recall(q["expected"], combined),
            "u_topic": recall(q["expected"], union_all),
            "u_topic_cov": recall(q["expected"], union_all, k=len(union_all) or 1),
            "u_both": recall(q["expected"], union_both),
            "topic_size": len(topic_all), "union_size": len(union_all), "kw_hits": len(ids),
            "topic_name": q["topic"],
        })
    return rows


def load_semantic_rankings(gold, ix):
    """{gold id: [passage id, ...] top SEMANTIC_TOP by cosine}, or None if the vectors are absent."""
    from fsearch import semantic
    path = semantic.store_path(cfg=LEGACY_768)  # the pilot's 768-dim passage vectors
    if not os.path.exists(path):
        return None
    ids = ix.store["id"]
    pv = semantic.load_vectors("passage", set(ids), path)
    qv = semantic.load_vectors("gold", {g["id"] for g in gold}, path)
    if any(i not in pv for i in ids) or any(g["id"] not in qv for g in gold):
        return None
    ranked = semantic.rank_queries([qv[g["id"]] for g in gold], ids, [pv[i] for i in ids], SEMANTIC_TOP)
    return {g["id"]: [pid for pid, _ in r] for g, r in zip(gold, ranked)}


def add_semantic(rows, gold, ix, rankings):
    pos = {pid: n for n, pid in enumerate(ix.store["id"])}
    for r, q in zip(rows, gold):
        sem = rankings[q["id"]]
        kw = ix.search(q["query"])
        fused = [ix.passage_id(n) for n in rrf([kw, [pos[i] for i in sem]])]
        r["semantic"] = recall(q["expected"], sem)
        r["hybrid"] = recall(q["expected"], fused)


def macro(rows, key):
    return sum(r[key] for r in rows) / len(rows) if rows else 0.0


def print_table(rows):
    print("Seed set, to be reviewed by a domain reader. recall@%d unless noted." % K)
    print("%-4s %-44s %-14s %3s %9s %9s %10s %9s" % (
        "id", "query", "topic", "exp", "keyword", "topic", "topic-any", "kw+topic"))
    for r in rows:
        print("%-4s %-44s %-14s %3d %9.2f %9.2f %10.2f %9.2f   (kw hits %d, topic size %d)" % (
            r["id"], r["query"][:44], r["topic_name"][:14], r["n"], r["kw"], r["topic"],
            r["topic_cov"], r["both"], r["kw_hits"], r["topic_size"]))
    print("%-4s %-44s %-14s %3s %9.2f %9.2f %10.2f %9.2f" % (
        "avg", "(macro average)", "", "", macro(rows, "kw"), macro(rows, "topic"),
        macro(rows, "topic_cov"), macro(rows, "both")))
    print("topic-any: is the expected passage tagged with the topic at all, at any rank.")
    print("kw+topic: keyword query restricted to the topic, as the site does when both are set.")
    print("(the four columns above use keyword tags only, the v1 baseline)")
    print()
    print("Union of keyword and semantic tags, and meaning-based search (recall@%d)" % K)
    has_sem = "semantic" in rows[0]
    print("%-4s %-44s %9s %10s %9s %9s %9s" % ("id", "query", "u-topic", "u-topic-any", "u-kw+top", "semantic", "hybrid"))
    for r in rows:
        print("%-4s %-44s %9.2f %10.2f %9.2f %9s %9s   (union size %d)" % (
            r["id"], r["query"][:44], r["u_topic"], r["u_topic_cov"], r["u_both"],
            ("%.2f" % r["semantic"]) if has_sem else "skipped", ("%.2f" % r["hybrid"]) if has_sem else "skipped",
            r["union_size"]))
    print("%-4s %-44s %9.2f %10.2f %9.2f %9s %9s" % (
        "avg", "(macro average, n=%d)" % len(rows), macro(rows, "u_topic"), macro(rows, "u_topic_cov"), macro(rows, "u_both"),
        ("%.2f" % macro(rows, "semantic")) if has_sem else "skipped", ("%.2f" % macro(rows, "hybrid")) if has_sem else "skipped"))
    if not has_sem:
        print("semantic and hybrid skipped: no vectors in data-private/embeddings (expected in CI).")


NOTE = ("n=10 queries from evals/gold.yaml, a seed set chosen by one reader who is not a domain expert and "
        "not reviewed by a domain reader. Recall@10, macro average. Too small to separate close methods; "
        "read the direction, not the decimals. The tag rule and floor were fixed before these numbers were seen.")


def write_semantic_results(rows, path):
    keys = ["kw", "topic", "topic_cov", "both", "u_topic", "u_topic_cov", "u_both", "semantic", "hybrid"]
    macros = {k: round(macro(rows, k), 4) for k in keys if k in rows[0]}
    meta_path = os.path.join(ROOT, "data", "tags", "semantic.meta.json")
    meta = json.load(open(meta_path, encoding="utf-8")) if os.path.exists(meta_path) else {}
    out = {"n_queries": len(rows), "k": K, "note": NOTE, "macro_recall_at_10": macros,
           "tag_rule": {k: meta.get(k) for k in ("top_n", "percentile", "percentile_method", "floor", "tags")},
           "per_query": [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()
                          if k in ["id", "query", "n"] + keys} for r in rows]}
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(out, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print("wrote", path)


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--gold", default=os.path.join(HERE, "gold.yaml"))
    ap.add_argument("--data", default=None, help="folder with index.json and passages.json (default: build/eval, the pilot volumes)")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--write-baseline", action="store_true")
    ap.add_argument("--write-semantic", action="store_true", help="write evals/results-semantic.json")
    args = ap.parse_args(argv)
    ix = Index(args.data)
    gold = load_gold(args.gold)
    problems = verify_gold(gold, ix)
    if problems:
        print("GOLD SET DOES NOT MATCH THE PASSAGES:")
        print("\n".join("  " + p for p in problems))
        return 1
    rows = evaluate(gold, ix)
    rankings = load_semantic_rankings(gold, ix)
    if rankings is not None:
        add_semantic(rows, gold, ix, rankings)
    print_table(rows)
    base_path = os.path.join(HERE, "baseline.json")
    current = {k: round(macro(rows, k), 4) for k in ("kw", "topic", "topic_cov", "both")}
    if args.write_baseline:
        with open(base_path, "w", encoding="utf-8") as fh:
            json.dump(current, fh, indent=2)
        print("baseline written:", current)
    if args.write_semantic:
        write_semantic_results(rows, os.path.join(HERE, "results-semantic.json"))
    if args.check:
        with open(base_path, encoding="utf-8") as fh:
            base = json.load(fh)
        bad = [k for k in base if current[k] < base[k] - TOLERANCE]
        if bad:
            print("REGRESSION vs baseline:", {k: (base[k], current[k]) for k in bad})
            return 1
        print("no regression vs baseline", base)
    return 0


if __name__ == "__main__":
    sys.exit(main())
