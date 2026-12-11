# Free-tier study: 768 dimensions, 128 dimensions, merged chunks

Question: can search by meaning stay on Cloudflare's free plan when the corpus grows from the 3 pilot volumes (3,554 passages) to about 40,000 passages? Short answer: only with 128-dimension vectors on merged chunks. The production configuration (`embedding.json`, 768 dimensions, one vector per passage) is unchanged by this study.

Caveat first, because it limits every number below: the gold set is 10 queries, chosen by one reader who is not a domain expert, and not reviewed by a domain reader. One query moves a macro average by 0.1. Read the direction, not the decimals.

## The limits

From the Vectorize pricing page (https://developers.cloudflare.com/vectorize/platform/pricing/, fetched 2026-12-11), Workers Free plan:

- 5 million stored vector dimensions: stored vectors x dimensions.
- 30 million queried vector dimensions per month: (queries + stored vectors) x dimensions. The page's own example is 10,000 vectors of 768 dimensions queried 30,000 times, which it counts as (30,000 + 10,000) x 768.

The study assumes 1,000 searches a day (30,000 a month). Typing pauses in the browser fire `/api/semantic` too, so real calls can exceed searches; every queried-dimension figure below scales up with them.

## What was compared

| Config | Vector per | Dimensions | Vectors, pilot |
|---|---|---|---|
| 768 (production) | passage | 768 | 3,554 |
| 128 | passage | 128 | 3,554 |
| 128 + chunks | chunk | 128 | 2,429 |

128 is the Matryoshka size of `embeddinggemma-2`, requested from Workers AI with `dimensions: 128`. A probe of three passages showed the returned 128-dimension vectors match the first 128 numbers of the cached 768-dimension vectors, renormalised, at cosine 0.99996 to 0.99998. So the 128 option is a truncation of the 768 vector; it carries the same information minus the tail.

Chunks (`fsearch/chunk.py`): consecutive passages of the same author, work and unit are merged, in file order, until adding the next would take the joined text (passages separated by a blank line) over 2,000 characters. Never across units, works or authors. A passage over 2,000 characters stands alone. A chunk keeps the ordered list of its passage ids. On the pilot: 2,429 chunks for 3,554 passages (0.6835 chunks per passage, 1.46 passages per chunk, at most 18; 2,051 chunks are single passages). The chunk text is embedded with the same `title: ... | text: ...` template, using the first passage's title.

Scoring a chunk index. Vectorize returns its nearest 100 vectors, so the 100 nearest chunks are taken and each is expanded to its passages in document order; that list, cut to 100 passages (the same length the production list has), goes into the same Reciprocal Rank Fusion as before. This is the only order a chunk-only index can produce. The study also ran an oracle order (passages within a chunk ranked by their own 128-dimension cosine) that needs the per-passage vectors the free plan cannot hold; it gave the same macro recall.

## Retrieval results

Same 10 gold queries, recall@10 per query, macro average (`evals/results-free-tier.json`, produced by `python evals/study_free_tier.py`, offline brute force). The 768 row is recomputed through the same code and reproduces the committed `results-semantic.json` semantic figure of 0.32 (hybrid 0.3033, shown as 0.30 in the README).

| Config | Semantic recall@10 | Hybrid recall@10 |
|---|---|---|
| Keyword only (for reference) | n/a | 0.247 |
| 768, per passage (production) | 0.320 | 0.303 |
| 128, per passage | 0.235 | 0.283 |
| 128 + chunks (document order) | 0.300 | 0.283 |
| 128 + chunks, hybrid on the whole expansion of 100 chunks (about 139 passages) | 0.300 | 0.267 |

What it says: dropping to 128 dimensions costs semantic recall (0.32 to 0.235, about one expected passage in two queries). Merging chunks wins most of it back (0.30), because ten result slots then cover about 14 passages of semantic neighbourhood. Hybrid is within 0.02 for all three, which on n = 10 is two passages in total; fusion did not beat semantic alone for 768 either. These are not distinguishable.

## Storage and query arithmetic

Full corpus assumption: 40,000 passages. The chunk count extrapolates the pilot ratio (0.6835), giving 27,338 chunks. Queries: 1,000 a day, 30,000 a month.

| Config | Vectors, pilot | Stored dims, pilot | Vectors, full | Stored dims, full | % of 5M | Queried dims per month, full | % of 30M |
|---|---|---|---|---|---|---|---|
| 768 per passage | 3,554 | 2,729,472 | 40,000 | 30,720,000 | 614% | 53,760,000 | 179% |
| 128 per passage | 3,554 | 454,912 | 40,000 | 5,120,000 | 102% | 8,960,000 | 30% |
| 128 + chunks | 2,429 | 310,912 | 27,338 | 3,499,264 | 70% | 7,339,264 | 24% |

Two things in this table are worth stating plainly.

- 768 does not scale on the free plan at all. It already uses 55% of the stored allowance on the pilot, and at 1,000 searches a day it uses about 25.8 million of the 30 million queried dimensions a month (86%) on the pilot alone. A busier month on today's production setup would run out before the corpus grows.
- 128 per passage misses the stored limit by 2% (5.12M against 5M). Chunks are what make it fit, with about 30% headroom.

## Topic tags under 128 dimensions

Same fixed rule as `docs/architecture.md` 3b: a passage (or chunk) gets a topic if it is in the topic's top 40 and at or above the 99th percentile (nearest rank) of all unit x topic cosines, recomputed for each config. The committed tags in `data/tags/semantic.jsonl` were not touched. The 768 row is recomputed as a check and matches the committed file exactly (1,689 tags, floor 0.6912).

| Config | Floor | Tags (units) | Passage-topic pairs | Passages tagged | Topics with tags | Of the committed 768 tags, kept | Of the new tags, also in 768 |
|---|---|---|---|---|---|---|---|
| 768 (recomputed) | 0.6912 | 1,689 | 1,689 | 1,100 | 66 | 100% | 100% |
| 128, per passage | 0.8058 | 1,291 | 1,291 | 830 | 65 | 624 (37%) | 48% |
| 128 + chunks, expanded to passages | 0.8089 | 1,035 chunk tags | 1,619 | 1,008 | 65 | 548 (32%) | 34% |

For the chunk row, a chunk tag is applied to every passage in the chunk, so the 1,035 chunk tags become 1,619 passage tags; with the top-40 rule a topic takes 40 chunks, which is about 58 passages, a looser filter than 40 passages. The 128-dimension floor is much higher (0.81 against 0.69) because truncated vectors have higher cosines across the board; the percentile rule absorbs that. The tag sets overlap only partly with the 768 tags (Jaccard 0.27 for 128, 0.20 for chunks). No gold-set measure of tag quality exists for either, so the study cannot say which set is better, only that they differ a lot. Recommendation: keep the committed 768 tags. Tagging is offline, reads `data-private/`, and is not limited by Vectorize, so it does not have to share the search index's configuration.

## Recommendation

For the full corpus on the free plan, use 128 dimensions on merged chunks (2,000 characters). It is the only tested configuration that fits both limits (about 70% of stored dimensions, about 24% of monthly queried dimensions at 1,000 searches a day) and it retains most of the 768-dimension recall on the seed set (semantic 0.30 against 0.32, hybrid 0.28 against 0.30).

Costs of this choice that the numbers do not show:

- The Worker has to turn chunk ids into passage ids. The mapping (chunk id to ordered passage ids, about 2,400 entries on the pilot) is a static file built with the index, not data in Vectorize. Chunk ids are the first passage id plus `+N`, at most 52 bytes here, under Vectorize's 64-byte limit.
- Within a chunk the passages appear in document order, not by relevance; a reader sees a chunk's passages together.
- The extrapolation assumes the full corpus chunks like the pilot (0.68 chunks per passage). Authors whose passages run long chunk less. If the real ratio were 0.9, the full corpus would be 36,000 chunks, 4.6M stored dimensions, 92% of the limit: still free but with little room. Re-measure on the real corpus before indexing it, and raise the chunk cap (not tested here) if it comes out higher.
- The gain from chunking may be partly the metric: recall@10 counts passages, and a chunk fills ten slots with about 14 neighbouring passages. A study with reviewed gold passages, and ideally n of 50 or more, is needed before treating 0.30 against 0.235 as a real difference. n = 10, the gold set is unreviewed, and the 768 setup is still the best tested by 0.02 to 0.09.
- If the free plan is not a hard constraint, the Workers Paid plan ($5 a month base) includes 10M stored and 50M queried dimensions, with overage at $0.05 per 100M stored and $0.01 per million queried. By the page's formula, 768 dimensions on 40,000 passages would cost about $5 a month in total (about 20.7M stored dimensions over the allowance, about 3.8M queried over). That keeps the best-tested recall and is the way out if staying free matters less than recall.

## Cost of the study

Workers AI, `embeddinggemma-2`: 209 calls and 939,198 tokens for the 128-dimension passages, topics and gold queries (144.6 neurons); 204 calls and 911,750 tokens for the chunks (140.4 neurons); a 3-text probe (0.07 neurons). About 285 neurons tonight, well under the 3,000 budget and the 10,000 a day free allocation. Vectorize indexes were not created or modified.

## Reproduce

```
cd tools/embedder && npx wrangler dev --port 8812          # local helper, uses your wrangler login
python -m fsearch.embed run --dims 128                      # cached in data-private/embeddings/embeddinggemma-2-128.jsonl
python -m fsearch.embed run --dims 128 --chunk-max-chars 2000   # ...-128-chunk2000.jsonl (chunks only; queries come from the 128 file)
python -m fsearch.embed run --dims 128 --dry-run            # count texts and estimate neurons, call nothing
python evals/study_free_tier.py                             # writes evals/results-free-tier.json
```

The helper accepts 128, 256, 512 or 768 for `dimensions` and defaults to the `embedding.json` value, so production runs are unaffected.
