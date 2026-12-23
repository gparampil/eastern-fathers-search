"""Merge consecutive passages into chunks. The chunk is the unit of search, of the vector index and of a result card.

A chunk holds consecutive passages of the same author, work and unit, in the order they appear in
the file, and stops before it would exceed max_chars (passage texts joined by a blank line). A passage
longer than max_chars is a chunk of its own. A chunk keeps the ids of its passages, in order.

The volumes whose OCR text was cleaned by hand keep the boundaries they had before (chunk_pins.json): shorter
texts would otherwise merge differently, renumber every later chunk and break stored chunk ids. A cleaned passage
can be empty (the scan showed it to be apparatus, not the translator's text); it keeps its id and adds no text.
"""
import functools
import json
import os

JOIN = "\n\n"
PINS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "chunk_pins.json")


@functools.lru_cache(maxsize=1)
def chunk_pins():
    """(ids that start a chunk, ids that follow in one) for the pinned volumes."""
    with open(PINS, encoding="utf-8") as fh:
        pins = json.load(fh)
    return frozenset(pins["starts"]), frozenset(pins["followers"])


def build_chunks(passages, max_chars=2000):
    chunks, cur = [], None
    starts, followers = chunk_pins()
    for p in passages:
        key = (p["author"], p["work"], p["unit"])
        pid = p.get("id")
        if cur is not None and cur["key"] == key and pid not in starts and (
                pid in followers or cur["chars"] + len(JOIN) + len(p["text"]) <= max_chars):
            cur["passages"].append(p)
            cur["chars"] += len(JOIN) + len(p["text"])
        else:
            if cur is not None:
                chunks.append(cur)
            cur = {"key": key, "passages": [p], "chars": len(p["text"])}
    if cur is not None:
        chunks.append(cur)
    out = []
    for c in chunks:
        ps = c["passages"]
        first = ps[0]
        out.append({
            "id": first["id"] if len(ps) == 1 else "%s+%d" % (first["id"], len(ps) - 1),
            "passage_ids": [p["id"] for p in ps],
            "author": first["author"], "author_short": first["author_short"], "work": first["work"],
            "unit": first["unit"], "unit_title": first.get("unit_title"),
            "text": JOIN.join(p["text"] for p in ps if p["text"]),
            "texts": [p["text"] for p in ps],
            "citations": [p.get("citation", "") for p in ps],
        })
    return out


@functools.lru_cache(maxsize=4)
def corpus_passages(passages_dir=None):
    """Every passage under data/passages, files sorted by name. No manifest filter: the vectors cover all of
    these files, so the chunk numbers below are only valid for exactly this list."""
    import glob
    import json
    import os
    from . import ROOT
    passages_dir = passages_dir or os.path.join(ROOT, "data", "passages")
    out = []
    for path in sorted(glob.glob(os.path.join(passages_dir, "*.jsonl"))):
        with open(path, encoding="utf-8") as fh:
            out.extend(json.loads(line) for line in fh if line.strip())
    return out


@functools.lru_cache(maxsize=4)
def corpus_chunks(passages_dir=None, max_chars=None):
    """(Cached; callers must not modify the lists.) The one numbering of the corpus: (passages, chunks). Chunk number n is the 0-based position in the chunk
    list; the Vectorize id is "c<n>"; one search result is one chunk. Every consumer (vector export, passage
    shards, topic tags, the Worker module) must come through here. max_chars defaults to embedding.json."""
    from .embedding import CONFIG
    passages = corpus_passages(passages_dir)
    return passages, build_chunks(passages, max_chars or CONFIG["chunk_max_chars"])


def chunk_vector_id(n):
    return "c%d" % n
