"""Merge consecutive passages into chunks (free-tier study; production still indexes single passages).

A chunk holds consecutive passages of the same author, work and unit, in the order they appear in
the file, and stops before it would exceed max_chars (passage texts joined by a blank line). A passage
longer than max_chars is a chunk of its own. A chunk keeps the ids of its passages, in order.
"""
JOIN = "\n\n"


def build_chunks(passages, max_chars=2000):
    chunks, cur = [], None
    for p in passages:
        key = (p["author"], p["work"], p["unit"])
        if cur is not None and cur["key"] == key and cur["chars"] + len(JOIN) + len(p["text"]) <= max_chars:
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
            "text": JOIN.join(p["text"] for p in ps),
        })
    return out
