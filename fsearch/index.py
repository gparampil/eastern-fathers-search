"""Build the static search index into site/data/.

Files
  index.json     normalisation rules + stopwords, inverted index (delta-coded
                 passage numbers), topic -> passage numbers, authors, parity vectors
  passages.json  columnar passage store (id, author, work, citation, text)
  site.json      what the browser needs besides passages.json: name, authors, topics, topic -> passage
                 numbers and the stopword list (used only to pick words to highlight). Topic membership
                 here is the semantic tags only (owner decision 2026-12-12); index.json keeps the keyword
                 and union lists for the evals

fsearch/search.py, the evals and the topic-page builder read index.json and passages.json. The browser
(site/search.js) searches by meaning through /api/semantic and reads only site.json and passages.json,
so index.json (the word index, about 0.9 MB) is kept out of the deployed assets by site/.assetsignore.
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


def site_topics(index):
    """Topic records as the site shows them: the count is the number of passages filed by meaning (semantic tags only).
    index.json keeps the union count for the evals, which still measure the keyword and union modes."""
    sem = index.get("topic_semantic", {})
    return [dict(t, count=len(sem.get(t["id"], []))) for t in index["topics"]]


def site_meta(index):
    """The slice of index.json the browser reads: no inverted index, no parity vectors. The site files passages
    under a topic by meaning only, so topic_passages here is the semantic list (strongest cosine first)."""
    sem = index.get("topic_semantic", {})
    return {"name": index["name"], "authors": index["authors"], "stopwords": index["stopwords"],
            "topics": site_topics(index),
            "topic_passages": {t["id"]: sem.get(t["id"], []) for t in index["topics"]}}


def load_tags(path):
    tags = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    row = json.loads(line)
                    tags[row["id"]] = row["topics"]
    return tags


def load_semantic(path):
    """data/tags/semantic.jsonl -> {passage id: [(topic id, cosine)]}; a missing file means none."""
    out = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    row = json.loads(line)
                    out.setdefault(row["id"], []).append((row["topic"], row["score"]))
    return out


def build(passages, tags, topics, semantic=None):
    """tags: keyword tags {id: [[topic, count]]}; semantic: {id: [(topic, cosine)]}.
    Each topic list is the union: keyword-tagged passages first (strongest cue evidence, then book
    order), then semantic-only passages by cosine. topic_keyword is the keyword-only list (old order)
    and topic_semantic the semantic one, so the source of every tag is known: keyword, semantic or both."""
    authors = sorted({p["author"] for p in passages})
    a_idx = {a: i for i, a in enumerate(authors)}
    postings = {}
    for n, p in enumerate(passages):
        for term in set(tokenize(p["text"])):
            postings.setdefault(term, []).append(n)
    by_topic = {t["id"]: [] for t in topics}
    sem_topic = {t["id"]: [] for t in topics}
    pos = {p["id"]: n for n, p in enumerate(passages)}
    for pid, tl in tags.items():
        if pid not in pos:
            continue
        for tid, score in tl:
            by_topic[tid].append((score, pos[pid]))
    for pid, tl in (semantic or {}).items():
        if pid not in pos:
            continue
        for tid, score in tl:
            sem_topic[tid].append((score, pos[pid]))
    topic_keyword, topic_semantic, topic_lists = {}, {}, {}
    for tid, pairs in by_topic.items():
        pairs.sort(key=lambda x: (-x[0], x[1]))  # strongest evidence first, then book order
        topic_keyword[tid] = [n for _, n in pairs]
        spairs = sorted(sem_topic[tid], key=lambda x: (-x[0], x[1]))
        topic_semantic[tid] = [n for _, n in spairs]
        have = set(topic_keyword[tid])
        topic_lists[tid] = topic_keyword[tid] + [n for _, n in spairs if n not in have]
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
        "topic_keyword": topic_keyword,
        "topic_semantic": topic_semantic,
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
    ap.add_argument("--semantic", default=os.path.join(ROOT, "data", "tags", "semantic.jsonl"))
    ap.add_argument("--topics", default=os.path.join(ROOT, "topics.yaml"))
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "data"))
    ap.add_argument("--manifest", default=os.path.join(ROOT, "data", "manifest.json"),
                    help="volumes with live=false are staged and kept out of the site index")
    args = ap.parse_args(argv)
    passages = load_passages(args.passages, args.manifest)
    topics = load_vocab(args.topics)
    index, store = build(passages, load_tags(args.tags), topics, load_semantic(args.semantic))
    os.makedirs(args.out, exist_ok=True)
    for name, obj in (("index.json", index), ("passages.json", store), ("site.json", site_meta(index))):
        path = os.path.join(args.out, name)
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
        print("%s: %.1f MB" % (path, os.path.getsize(path) / 1e6))
    print("%d passages, %d terms" % (len(passages), len(index["terms"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
