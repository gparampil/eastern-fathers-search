"""Build the static search data.

The unit of everything on the site is the chunk: consecutive passages of one author, work and unit, up to 2,000
characters (fsearch.chunk.corpus_chunks, the one numbering). One search result is one card is one chunk. The browser
never loads the whole corpus; it loads small static shards on demand.

Site build (python -m fsearch.index), into site/data/:
  site.json     the one file the browser loads at start: name, authors, topics, topic_passages (topic -> chunk
                numbers, best first), stopwords (used only to pick words to highlight), count (passages), chunks,
                volumes, shard (chunks per shard file), author_runs ([[first chunk, author index], ...]: the author of
                chunk n is the last run starting at or before n) and v (a short hash of every chunk id and text)
  p/<k>.json    shard k holds chunks 16k .. 16k+15: {"v": v, "k": k, "chunks": [{id, author, work, citation, text: [...]}]}
                (v repeats site.json's, so a page opened before a deploy notices a newer shard instead of showing it)
                (id is the first passage's id; text is the passage texts in order; a multi-passage chunk's citation
                states the whole range). passages.json and index.json are no longer written; stale ones are deleted.
and functions/_lib/corpus.json, the small module the Worker imports (authors, author_runs, topic_passages, v).
It is committed, and a test fails if it differs from a fresh build.

Eval build (python -m fsearch.index --eval), into build/eval/ (git-ignored, outside site/): index.json (word index,
keyword and semantic topic lists, parity vectors) and passages.json (columnar passage store) for the three pilot
volumes only, which is what evals/gold.yaml, evals/baseline.json and fsearch/search.py cover.
"""
import argparse
import glob
import hashlib
import json
import os
import shutil
import sys

from . import NAME, ROOT, utf8_stdout
from .chunk import corpus_chunks
from . import quarantine
from .embedding import PILOT
from .semantic import CHUNK_TAGS_PATH, load_chunk_tags
from .tag import load_passages, load_vocab
from .textutil import STOPWORDS, fold, stem, tokenize

SHARD = 16
# The three volumes the evals cover (gold.yaml, baseline.json). The site itself serves every volume.
EVAL_DIR = os.path.join(ROOT, "build", "eval")
WORKER_MODULE = os.path.join(ROOT, "functions", "_lib", "corpus.json")
MANIFEST = os.path.join(ROOT, "data", "manifest.json")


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




# ---------------------------------------------------------------- site build (chunks)

def citation_range(first, last):
    """Citation of a chunk of several passages. A single passage keeps its citation. When the first and last
    citations differ only in the trailing locator (after the last comma), say "<shared start>, <first locator> to
    <last locator>" (Treatise 45, para 18 to para 22); otherwise "<first citation> to <last citation>"."""
    if first == last:
        return first
    fh, _, ft = first.rpartition(", ")
    lh, _, lt = last.rpartition(", ")
    if fh and fh == lh:
        return "%s, %s to %s" % (fh, ft, lt)
    return "%s to %s" % (first, last)


def chunk_citation(chunk):
    cites = chunk["citations"]
    return citation_range(cites[0], cites[-1])


def corpus_version(chunks):
    """Short hash of every chunk id and text: changes when anything a visitor could see or a vector depends on changes."""
    h = hashlib.sha256()
    for c in chunks:
        h.update(c["id"].encode("utf-8"))
        h.update(b"\x00")
        h.update(c["text"].encode("utf-8"))
        h.update(b"\x01")
    return h.hexdigest()[:12]


def author_runs(chunks, authors):
    """[[first chunk number, author index], ...]: a new run starts wherever the author changes."""
    a_idx = {a: i for i, a in enumerate(authors)}
    runs = []
    for n, c in enumerate(chunks):
        a = a_idx[c["author"]]
        if not runs or runs[-1][1] != a:
            runs.append([n, a])
    return runs


def author_of(runs, n):
    """Author index of chunk n from author_runs (binary search); the browser and the Worker do the same."""
    lo, hi = 0, len(runs) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if runs[mid][0] <= n:
            lo = mid
        else:
            hi = mid - 1
    return runs[lo][1]


def chunk_record(chunk, a_idx):
    return {"id": chunk["passage_ids"][0], "author": a_idx[chunk["author"]], "work": chunk["work"],
            "citation": chunk_citation(chunk), "text": [t for t in chunk["texts"] if t]}


def site_topic_records(topics, topic_chunks):
    return [{"id": t["id"], "name": t["name"], "definition": t["definition"], "count": len(topic_chunks[t["id"]])} for t in topics]


def build_site(passages, chunks, topics, topic_chunks):
    """(site.json object, [shard objects]) for the chunk list. topic_chunks: {topic id: [chunk number, ...] best first}."""
    authors = sorted({p["author"] for p in passages})
    a_idx = {a: i for i, a in enumerate(authors)}
    topic_chunks = quarantine.drop_from_topics(topic_chunks, quarantine.compute(passages, chunks)[0])  # garbled OCR chunks are filed under no topic
    records = [chunk_record(c, a_idx) for c in chunks]
    v = corpus_version(chunks)
    shards = [{"v": v, "k": k, "chunks": records[k * SHARD:(k + 1) * SHARD]} for k in range((len(records) + SHARD - 1) // SHARD)]
    site = {"name": NAME, "authors": authors, "topics": site_topic_records(topics, topic_chunks),
            "topic_passages": {t["id"]: topic_chunks[t["id"]] for t in topics}, "stopwords": STOPWORDS,
            "count": len(passages), "chunks": len(chunks), "volumes": len({p["source"] for p in passages}),
            "shard": SHARD, "author_runs": author_runs(chunks, authors), "v": v}
    return site, shards


def worker_module(site):
    """What the Worker needs and nothing more (it must not parse shards: free-plan CPU is 10 ms)."""
    return {"v": site["v"], "authors": site["authors"], "author_runs": site["author_runs"],
            "topic_passages": site["topic_passages"]}


def check_all_live(passages_dir, manifest_path):
    """The vectors and chunk numbers cover every file in data/passages, so every one must be live."""
    with open(manifest_path, encoding="utf-8") as fh:
        live = {i["slug"]: i.get("live") for i in json.load(fh)["included"]}
    bad = [os.path.basename(p)[:-6] for p in sorted(glob.glob(os.path.join(passages_dir, "*.jsonl")))
           if live.get(os.path.basename(p)[:-6]) is not True]
    if bad:
        raise SystemExit("volumes with a file in data/passages but not live in the manifest: %s. The chunk numbers and "
                         "vectors cover every file, so staging a volume would renumber the rest." % ", ".join(bad))


def dump(obj, path):
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
    return os.path.getsize(path)


def write_site(site, shards, out):
    """Write site.json and the shards; delete files earlier builds left (passages.json, index.json, old shards)."""
    os.makedirs(out, exist_ok=True)
    for stale in ("passages.json", "index.json"):
        if os.path.exists(os.path.join(out, stale)):
            os.remove(os.path.join(out, stale))
    pdir = os.path.join(out, "p")
    if os.path.isdir(pdir):
        shutil.rmtree(pdir)
    os.makedirs(pdir)
    total = dump(site, os.path.join(out, "site.json"))
    for sh in shards:
        total += dump(sh, os.path.join(pdir, "%d.json" % sh["k"]))
    return total


def build_eval(out=EVAL_DIR, passages_dir=None, tags=None, semantic_tags=None, topics_path=None):
    """index.json and passages.json for the pilot volumes only (see the module docstring)."""
    passages_dir = passages_dir or os.path.join(ROOT, "data", "passages")
    passages = []
    for slug in sorted(PILOT):
        with open(os.path.join(passages_dir, slug + ".jsonl"), encoding="utf-8") as fh:
            passages.extend(json.loads(line) for line in fh if line.strip())
    topics = load_vocab(topics_path)
    index, store = build(passages, load_tags(tags or os.path.join(ROOT, "data", "tags", "keyword.jsonl")), topics,
                         load_semantic(semantic_tags or os.path.join(ROOT, "data", "tags", "semantic.jsonl")))
    os.makedirs(out, exist_ok=True)
    for name, obj in (("index.json", index), ("passages.json", store)):
        dump(obj, os.path.join(out, name))
    return index, store


def read_shard(data_dir, k):
    with open(os.path.join(data_dir, "p", "%d.json" % k), encoding="utf-8") as fh:
        return json.load(fh)


def read_site(data_dir):
    with open(os.path.join(data_dir, "site.json"), encoding="utf-8") as fh:
        return json.load(fh)


def read_chunks(data_dir, site, numbers):
    """{chunk number: record} for the wanted chunks, reading only the shards that hold them."""
    out, loaded = {}, {}
    for n in numbers:
        k = n // site["shard"]
        if k not in loaded:
            loaded[k] = read_shard(data_dir, k)["chunks"]
        out[n] = loaded[k][n % site["shard"]]
    return out


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--passages", default=os.path.join(ROOT, "data", "passages"))
    ap.add_argument("--topics", default=os.path.join(ROOT, "topics.yaml"))
    ap.add_argument("--chunk-tags", default=CHUNK_TAGS_PATH)
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "data"))
    ap.add_argument("--worker-module", default=WORKER_MODULE)
    ap.add_argument("--manifest", default=MANIFEST)
    ap.add_argument("--eval", action="store_true", help="build only the pilot eval files (index.json, passages.json) into --eval-out")
    ap.add_argument("--eval-out", default=EVAL_DIR)
    args = ap.parse_args(argv)
    if args.eval:
        index, store = build_eval(args.eval_out)
        print("eval: %d passages, %d terms -> %s" % (len(store["id"]), len(index["terms"]), args.eval_out))
        return 0
    check_all_live(args.passages, args.manifest)
    passages, chunks = corpus_chunks(args.passages)
    topics = load_vocab(args.topics)
    topic_chunks = load_chunk_tags(chunks, [t["id"] for t in topics], args.chunk_tags)
    site, shards = build_site(passages, chunks, topics, topic_chunks)
    total = write_site(site, shards, args.out)
    mod = worker_module(site)
    numbers, _ = quarantine.compute(passages, chunks)
    quarantine.write(quarantine.build_record(site["v"], chunks, numbers))
    with open(args.worker_module, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(mod, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")
    biggest = max(os.path.getsize(os.path.join(args.out, "p", f)) for f in os.listdir(os.path.join(args.out, "p")))
    print("%d passages, %d chunks, %d shards, %.1f MB in %s (largest shard %.0f KB), v=%s"
          % (len(passages), len(chunks), len(shards), total / 1e6, args.out, biggest / 1e3, site["v"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
