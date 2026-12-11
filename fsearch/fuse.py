"""Reciprocal Rank Fusion, twin of rrf() in site/search.js (tests/test_semantic.py runs both).

score(item) = sum over rankings of 1 / (K + rank), rank counted from 1. Ties are broken by the item
itself (ascending passage number), so the order is the same in Python and JavaScript. The sums are
added in ranking order, so both languages produce bit-identical doubles.
"""
K = 60
SEMANTIC_TOP = 100  # Vectorize topK without values or metadata; the evals use the same cut


def rrf(rankings, k=K):
    score = {}
    for ranking in rankings:
        for i, item in enumerate(ranking):
            score[item] = score.get(item, 0.0) + 1.0 / (k + i + 1)
    return sorted(score, key=lambda x: (-score[x], x))
