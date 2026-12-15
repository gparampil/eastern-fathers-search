# Search quality studies (2026-12-12 to 15)

What was tried to improve search by meaning, and what was kept. The figures come from the 10 questions in `evals/gold.yaml`, which cover the three pilot volumes only and were not chosen by a domain expert. Read the direction, not the decimals.

| Idea | Right passages in the top 10 (pilot volumes; today's search then: 0.32) | Decision |
|---|---|---|
| Re-ranker (`bge-reranker-base`) over the top 50 or top 100 | 0.19 and 0.20 | Rejected: worse, and it cannot recover a passage the first step missed. |
| Other embedding models: Qwen3-Embedding-0.6B, bge-m3 | 0.27 and 0.20 | Rejected: no case to switch. |
| A small language model rewriting the query first | 0.33 to 0.35 | Rejected: the gain is within noise, and off-topic queries were rewritten into church language and got past the score cut-off. |
| More volumes: 28 instead of 3 | Not measured (the gold set covers the pilot only) | Adopted: many searches had no good answer in three volumes. |

## Scoring on the live index

Vectorize scores from compressed vectors by default. At 128 dimensions those scores are far off: a vector against itself scores 0.72, not 1.0, so a cut-off set on exact cosines removed every result. On 14 queries, compared with brute force over all 26,381 chunks:

| Method | True top 10 found |
|---|---|
| Top 50 with `returnValues: true` | 84% |
| Approximate top 100, then exact cosine with `getByIds` (used) | 94% |
