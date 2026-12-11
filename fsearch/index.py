"""Build the static search index into site/data/.

Files
  index.json     normalisation rules + stopwords, inverted index (delta-coded
                 passage numbers), topic -> passage numbers, authors, parity vectors
  passages.json  columnar passage store (id, author, work, citation, text)

The browser (site/search.js) and fsearch/search.py both read these files, so the
rules live in one place.
"""
import argparse
import json
import os
import sys

from . import NAME, ROOT, utf8_stdout
from .tag import load_passages, load_vocab
from .textutil import STOPWORDS, fold, stem, tokenize

PARITY_WORDS = ["baptism", "baptized", "baptizing", "churches", "priests", "ties", "glass",
                "loved", "loving", "bishop's", "Hexæmeron", "Saviour", "fasting", "wives",
                "passions", "crucified", "being", "Spirit", "mysteries", "unction"]
PARITY_TEXTS = [
    "The Holy Spirit and the Churches' mysteries; baptized, baptizing, baptism!",
    "Hexæmeron: the nine homilies on the six days (Genesis 1:1).",
    "Thou hast loved Thy servants, O Lord; they have fasted and prayed.",
]


def delta(sorted_ids):
    out, prev = [], 0
    for i in sorted_ids:
        out.append(i - prev)
        prev = i
    return out


def load_tags(path):
    tags = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    row = json.loads(line)
                    tags[row["id"]] = row["topics"]
    return tags


def build(passages, tags, topics):
    authors = sorted({p["author"] for p in passages})
    a_idx = {a: i for i, a in enumerate(authors)}
    postings = {}
    for n, p in enumerate(passages):
        for term in set(tokenize(p["text"])):
            postings.setdefault(term, []).append(n)
    by_topic = {t["id"]: [] for t in topics}
    pos = {p["id"]: n for n, p in enumerate(passages)}
    for pid, tl in tags.items():
        if pid not in pos:
            continue
        for tid, score in tl:
            by_topic[tid].append((score, pos[pid]))
    topic_lists = {}
    for tid, pairs in by_topic.items():
        pairs.sort(key=lambda x: (-x[0], x[1]))  # strongest evidence first, then book order
        topic_lists[tid] = [n for _, n in pairs]
    index = {
        "name": NAME,
        "version": 1,
        "count": len(passages),
        "rules": {
            "tokenize": "fold(lower, NFKD, strip marks, ae/oe ligatures) then [a-z0-9]+; "
                        "drop length<2 and stopwords; then stem()",
            "stem": "stem-v1 (see fsearch/textutil.py and site/search.js)",
        },
        "stopwords": STOPWORDS,
        "authors": authors,
        "topics": [{"id": t["id"], "name": t["name"], "definition": t["definition"],
                    "count": len(topic_lists[t["id"]])} for t in topics],
        "topic_passages": topic_lists,
        "terms": {term: delta(ids) for term, ids in sorted(postings.items())},
        "parity": {"stems": [[w, stem(fold(w))] for w in PARITY_WORDS],
                   "tokens": [[t, tokenize(t)] for t in PARITY_TEXTS]},
    }
    store = {
        "id": [p["id"] for p in passages],
        "author": [a_idx[p["author"]] for p in passages],
        "work": [p["work"] for p in passages],
        "citation": [p["citation"] for p in passages],
        "text": [p["text"] for p in passages],
    }
    return index, store


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--passages", default=os.path.join(ROOT, "data", "passages"))
    ap.add_argument("--tags", default=os.path.join(ROOT, "data", "tags", "keyword.jsonl"))
    ap.add_argument("--topics", default=os.path.join(ROOT, "topics.yaml"))
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "data"))
    ap.add_argument("--manifest", default=os.path.join(ROOT, "data", "manifest.json"),
                    help="volumes with live=false are staged and kept out of the site index")
    args = ap.parse_args(argv)
    passages = load_passages(args.passages, args.manifest)
    topics = load_vocab(args.topics)
    index, store = build(passages, load_tags(args.tags), topics)
    os.makedirs(args.out, exist_ok=True)
    for name, obj in (("index.json", index), ("passages.json", store)):
        path = os.path.join(args.out, name)
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
        print("%s: %.1f MB" % (path, os.path.getsize(path) / 1e6))
    print("%d passages, %d terms" % (len(passages), len(index["terms"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
