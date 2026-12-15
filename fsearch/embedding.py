"""Embedding settings and text templates, shared with the Worker through embedding.json.

Python (build time) and functions/_lib/embedding.js (query time) must build the same
strings, or query vectors and passage vectors would not live in the same space.
tests/test_embedding.py runs both on the same samples.
"""
import hashlib
import json
import math
import os
import re

from . import ROOT

CONFIG_PATH = os.path.join(ROOT, "embedding.json")
_WS = re.compile(r"[ \t\n\r\f\v ]+")


def load_config(path=None):
    with open(path or CONFIG_PATH, encoding="utf-8") as fh:
        return json.load(fh)


CONFIG = load_config()


def clean(text):
    """Collapse runs of whitespace and trim. Same rule as functions/_lib/embedding.js."""
    return _WS.sub(" ", text).strip(" ")


def doc_title(p):
    return "%s, %s, %s" % (p["author_short"], p["work"], p.get("unit_title") or p["unit"])


def doc_text(p, cfg=None):
    cfg = cfg or CONFIG
    return cfg["doc_template"].format(title=clean(doc_title(p)), text=clean(p["text"]))


def query_text(q, cfg=None):
    cfg = cfg or CONFIG
    return cfg["query_template"].format(query=clean(q))


def topic_query_text(topic, cfg=None):
    cfg = cfg or CONFIG
    return query_text(cfg["topic_query_text"].format(name=clean(topic["name"]), definition=clean(topic["definition"])), cfg)


def text_key(prefixed, cfg=None):
    """Cache key: changes when the prefixed text, the model or the dimensions change."""
    cfg = cfg or CONFIG
    h = hashlib.sha256()
    h.update(("%s|%d|" % (cfg["model"], cfg["dimensions"])).encode("utf-8"))
    h.update(prefixed.encode("utf-8"))
    return h.hexdigest()


def est_tokens(text, cfg=None):
    cfg = cfg or CONFIG
    return int(math.ceil(len(text) / cfg["chars_per_token"]))


def batches_by_tokens(texts, budget=None, cfg=None, max_items=64):
    """Group consecutive texts so each group's estimated tokens stay within the budget.
    A single text over the budget goes alone. Returns lists of indexes into `texts`."""
    cfg = cfg or CONFIG
    budget = budget or cfg["tokens_per_call"]
    out, cur, used = [], [], 0
    for i, t in enumerate(texts):
        n = est_tokens(t, cfg)
        if cur and (used + n > budget or len(cur) >= max_items):
            out.append(cur)
            cur, used = [], 0
        cur.append(i)
        used += n
    if cur:
        out.append(cur)
    return out


def model_slug(cfg=None):
    """Cache file stem: model, dimensions and, for a study config, the chunk size. Production gives embeddinggemma-2-768."""
    cfg = cfg or CONFIG
    slug = "%s-%d" % (cfg["model"].split("/")[-1], cfg["dimensions"])
    if cfg.get("chunk_max_chars"):
        slug += "-chunk%d" % cfg["chunk_max_chars"]
    return slug


def study_config(dimensions, chunk_max_chars=None):
    """A copy of the production config with another size and, only if asked, chunking. embedding.json stays the production truth.
    study_config(768) is the old unchunked passage config, whatever production chunking is."""
    cfg = dict(CONFIG)
    cfg["dimensions"] = int(dimensions)
    cfg.pop("chunk_max_chars", None)
    if chunk_max_chars:
        cfg["chunk_max_chars"] = int(chunk_max_chars)
    return cfg


# The pilot-era setup: one 768-dimension vector per passage, index efs-passages. Kept for the pilot tags, the evals
# and the rollback (recreate efs-passages from data-private/embeddings/embeddinggemma-2-768.jsonl).
LEGACY_768 = dict(study_config(768), index="efs-passages")

# The three volumes the pilot indexed (index efs-passages) and the evals still cover.
PILOT = ("npnf1-09-chrysostom-priesthood", "npnf2-08-basil", "npnf2-13-ephrem-aphrahat")
