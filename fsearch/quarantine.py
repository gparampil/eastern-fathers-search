"""Quarantine: hide chunks that have nothing fit to show.

That is (1) clearly garbled OCR passages in the scanned volumes and (2) chunks whose passages are all empty because
hand cleaning showed them to be apparatus (footnotes), not the translator's text: chunk numbers are positional, so
such a chunk stays in the list and is hidden here. The scanned volumes were cleaned by hand on 2026-12-23; the
garbled-text check below stays as a guard.

Scope is the scanned text still left in the volumes in VOLUMES (for Cyril on Luke vol. 1 only Sermons 66 onward); clean
text is never touched, even where the pattern fires.
A passage is garbled when its text has at least THRESHOLD matches of PATTERN (replacement characters, markup and
scan debris, "Digitized by Google" stamps). The unit of search is the chunk (fsearch/chunk.py merges consecutive
passages), so a chunk is quarantined when ANY passage in it is garbled.

The list is written to functions/_lib/quarantine.json (compact: sorted chunk numbers, the corpus version, a reason and
the number of passages those chunks hold). fsearch.index drops the chunks from topic_passages (site.json and the Worker
module); the Worker drops them from every answer, and an editor pin cannot bring one back.

To lift it: delete the chunks from functions/_lib/quarantine.json (or set an empty list), or replace the volumes with
clean texts and rebuild (python -m fsearch.quarantine, then python run_all.py verify). A volume whose passages are no
longer garbled drops out by itself. Nothing is stored in the database.

    python -m fsearch.quarantine            write the list and print the report
    python -m fsearch.quarantine --check    exit 1 when the committed list is stale
"""
import argparse
import json
import os
import re
import sys

from . import ROOT
from .chunk import corpus_chunks

VOLUMES = (
    "cyril-alexandria-commentary-luke-payne-smith-vol1",
    "cyril-alexandria-commentary-luke-payne-smith-vol2",
    "narsai-liturgical-homilies-connolly",
)
# A volume that is only partly replaced by a clean transcription: {slug: first sermon that is still scanned text}.
SCANNED_FROM_SERMON = {"cyril-alexandria-commentary-luke-payne-smith-vol1": 66}
PATTERN = re.compile("[\ufffd#*^\\\\|~<>{}_@=]|Digitized|Google")
THRESHOLD = 3
REASON = "nothing to show: garbled OCR text, or a chunk that held only footnotes"
PATH = os.path.join(ROOT, "functions", "_lib", "quarantine.json")


def is_garbled(text):
    return len(PATTERN.findall(text)) >= THRESHOLD


def in_scope(passage):
    """True for a passage that is still scanned (OCR) text."""
    source = passage.get("source")
    if source not in VOLUMES:
        return False
    if source in SCANNED_FROM_SERMON:
        m = re.match(r"Sermons? (\d+)", passage.get("unit") or "")
        return bool(m) and int(m.group(1)) >= SCANNED_FROM_SERMON[source]
    return True


def passage_garbled(passage):
    """Only scanned (OCR) passages can be garbled; a clean volume or a replaced part of one is never touched."""
    return in_scope(passage) and is_garbled(passage["text"])


def compute(passages, chunks):
    """(sorted quarantined chunk numbers, per-volume stats). Stats: {slug: {passages, garbled, chunks, quarantined}}."""
    garbled_ids = {p["id"] for p in passages if passage_garbled(p)}
    src = {p["id"]: p.get("source") for p in passages}
    stats = {v: {"passages": 0, "garbled": 0, "chunks": 0, "quarantined": 0} for v in VOLUMES}
    for p in passages:
        if p.get("source") in stats:
            stats[p["source"]]["passages"] += 1
            stats[p["source"]]["garbled"] += p["id"] in garbled_ids
    out = []
    for n, c in enumerate(chunks):
        slug = src[c["passage_ids"][0]]
        bad = not c["text"] or any(i in garbled_ids for i in c["passage_ids"])
        if slug in stats:
            stats[slug]["chunks"] += 1
            stats[slug]["quarantined"] += bad
        if bad:
            out.append(n)
    return out, stats


def passage_count(chunks, numbers):
    return sum(len(chunks[n]["passage_ids"]) for n in numbers)


def build_record(version, chunks, numbers):
    empty = sum(not chunks[n].get("text", "x") for n in numbers)
    return {"v": version, "reason": REASON, "passages": passage_count(chunks, numbers), "empty": empty, "chunks": numbers}


def load(path=PATH):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def write(record, path=PATH):
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(record, fh, separators=(",", ":"))
        fh.write("\n")


def drop_from_topics(topic_chunks, numbers):
    """topic_chunks without the quarantined chunks (order kept)."""
    bad = set(numbers)
    return {t: [n for n in ns if n not in bad] for t, ns in topic_chunks.items()}


def report(passages, chunks, topic_chunks=None):
    from .index import corpus_version
    numbers, stats = compute(passages, chunks)
    lines = ["%-52s %9s %8s %7s %11s" % ("volume", "passages", "garbled", "chunks", "quarantined")]
    for v in VOLUMES:
        s = stats[v]
        lines.append("%-52s %9d %8d %7d %11d" % (v, s["passages"], s["garbled"], s["chunks"], s["quarantined"]))
    lines.append("total: %d chunks quarantined, %d passages hidden (corpus v=%s)" % (len(numbers), passage_count(chunks, numbers), corpus_version(chunks)))
    if topic_chunks is not None:
        after = drop_from_topics(topic_chunks, numbers)
        lost = sorted(((len(topic_chunks[t]) - len(after[t]), t) for t in topic_chunks if len(after[t]) != len(topic_chunks[t])), reverse=True)
        lines.append("topics losing members: %d of %d; worst: %s" % (
            len(lost), len(topic_chunks), ", ".join("%s -%d/%d" % (t, d, len(topic_chunks[t])) for d, t in lost[:8])))
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--passages", default=None)
    args = ap.parse_args(argv)
    from .index import corpus_version, load_chunk_tags, load_vocab, CHUNK_TAGS_PATH
    passages, chunks = corpus_chunks(args.passages)
    numbers, _ = compute(passages, chunks)
    record = build_record(corpus_version(chunks), chunks, numbers)
    if args.check:
        if not os.path.exists(PATH) or load() != record:
            print("quarantine.json is stale: run python -m fsearch.quarantine")
            return 1
        return 0
    write(record)
    topics = load_vocab(os.path.join(ROOT, "topics.yaml"))
    tc = load_chunk_tags(chunks, [t["id"] for t in topics], CHUNK_TAGS_PATH)
    print(report(passages, chunks, tc))
    print("wrote", PATH, os.path.getsize(PATH), "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
