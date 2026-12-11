"""Recall@10 for keyword search and for the topic filter, over evals/gold.yaml.

Reads only committed data: data/passages and the built index in site/data.
  python evals/run.py            print the table
  python evals/run.py --check    also fail if the macro averages drop below
                                 evals/baseline.json (minus a small tolerance)
  python evals/run.py --write-baseline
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
        topic_all = [ix.passage_id(n) for n in ix.idx["topic_passages"].get(q["topic"], [])]
        combined = [ix.passage_id(n) for n in ix.search(q["query"], topic=q["topic"])]
        rows.append({
            "id": q["id"], "query": q["query"], "n": len(q["expected"]),
            "kw": recall(q["expected"], ids),
            "topic": recall(q["expected"], topic_all),
            "topic_cov": recall(q["expected"], topic_all, k=len(topic_all) or 1),
            "both": recall(q["expected"], combined),
            "topic_size": len(topic_all), "kw_hits": len(ids),
            "topic_name": q["topic"],
        })
    return rows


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


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--gold", default=os.path.join(HERE, "gold.yaml"))
    ap.add_argument("--data", default=os.path.join(ROOT, "site", "data"))
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--write-baseline", action="store_true")
    args = ap.parse_args(argv)
    ix = Index(args.data)
    gold = load_gold(args.gold)
    problems = verify_gold(gold, ix)
    if problems:
        print("GOLD SET DOES NOT MATCH THE PASSAGES:")
        print("\n".join("  " + p for p in problems))
        return 1
    rows = evaluate(gold, ix)
    print_table(rows)
    base_path = os.path.join(HERE, "baseline.json")
    current = {k: round(macro(rows, k), 4) for k in ("kw", "topic", "topic_cov", "both")}
    if args.write_baseline:
        with open(base_path, "w", encoding="utf-8") as fh:
            json.dump(current, fh, indent=2)
        print("baseline written:", current)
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
