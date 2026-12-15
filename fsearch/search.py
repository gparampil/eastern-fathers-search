"""Python twin of site/search.js: same index, same rules, same ranking.

Ranking: AND of all query terms; score = total occurrences of the query terms
in the passage; ties broken by passage order. If AND matches nothing, fall back
to OR ranked by (distinct terms matched, occurrences).
"""
import json
import os

from . import ROOT
from .textutil import tokenize

EVAL_DIR = os.path.join(ROOT, "build", "eval")


class Index:
    def __init__(self, data_dir=None):
        """data_dir holds index.json and passages.json. By default it is build/eval, the word index of the three pilot
        volumes (the volumes evals/gold.yaml covers), built on first use. The site does not ship these files."""
        if data_dir is None:
            data_dir = EVAL_DIR
            if not os.path.exists(os.path.join(data_dir, "index.json")):
                from .index import build_eval
                build_eval(data_dir)
        with open(os.path.join(data_dir, "index.json"), encoding="utf-8") as fh:
            self.idx = json.load(fh)
        with open(os.path.join(data_dir, "passages.json"), encoding="utf-8") as fh:
            self.store = json.load(fh)
        self._postings = {}
        self._tokens = {}

    def postings(self, term):
        if term not in self._postings:
            deltas = self.idx["terms"].get(term, [])
            out, acc = [], 0
            for d in deltas:
                acc += d
                out.append(acc)
            self._postings[term] = out
        return self._postings[term]

    def tokens_of(self, n):
        if n not in self._tokens:
            self._tokens[n] = tokenize(self.store["text"][n])
        return self._tokens[n]

    def passage_id(self, n):
        return self.store["id"][n]

    def topic_list(self, topic, source="union"):
        """Passage numbers filed under a topic. source: "union" (what the site uses),
        "keyword" (keyword tags only, the v1 baseline) or "semantic"."""
        key = {"union": "topic_passages", "keyword": "topic_keyword", "semantic": "topic_semantic"}[source]
        return self.idx.get(key, self.idx["topic_passages"]).get(topic, [])

    def search(self, query, topic=None, author=None, limit=None, topic_source="union"):
        terms = list(dict.fromkeys(tokenize(query)))
        allowed = None
        if topic:
            allowed = set(self.topic_list(topic, topic_source))
        if author is not None:
            a = self.idx["authors"].index(author)
            by_author = {n for n, x in enumerate(self.store["author"]) if x == a}
            allowed = by_author if allowed is None else allowed & by_author
        if not terms:
            if topic:
                ranked = [n for n in self.topic_list(topic, topic_source)
                          if allowed is None or n in allowed]
                return ranked[:limit] if limit else ranked
            return []
        sets = [set(self.postings(t)) for t in terms]
        hit = set.intersection(*sets) if sets else set()
        mode = "and"
        if not hit:
            hit = set.union(*sets)
            mode = "or"
        if allowed is not None:
            hit &= allowed
        scored = []
        for n in hit:
            toks = self.tokens_of(n)
            counts = [toks.count(t) for t in terms]
            distinct = sum(1 for c in counts if c)
            scored.append((-(distinct if mode == "or" else 0), -sum(counts), n))
        scored.sort()
        ranked = [n for _, _, n in scored]
        return ranked[:limit] if limit else ranked
