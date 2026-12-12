# Full-corpus index plan (128 dimensions, merged chunks): plan only, nothing executed

Status: the full corpus is embedded offline (git-ignored vectors in `data-private/embeddings/embeddinggemma-2-128-chunk2000.jsonl`). No Vectorize index was created, changed or deleted, nothing was deployed, and the live `data/tags/semantic.jsonl` is untouched. Numbers below come from `python evals/full_corpus_128.py` (also written to `docs/full-corpus-numbers.json`).

## Exact counts

| | Value |
|---|---|
| Passages (all 28 volumes, Latin West excluded) | 37,997 |
| Chunks (consecutive passages of one author, work and unit, up to 2,000 characters) | 26,381 |
| Chunks per passage | 0.6943 (1.44 passages per chunk; the pilot ratio was 0.6835) |
| Single-passage chunks / largest chunk | 19,419 / 18 passages |
| Stored dimensions, 26,381 x 128 | 3,376,768 |
| Free plan stored limit | 5,000,000 (67.5% used, 1,623,232 spare, room for about 12,700 more chunks) |
| Queried dimensions a month at 1,000 searches a day, (30,000 + 26,381) x 128 | 7,216,768 of 30,000,000 (24.1%) |

For comparison: 128 dimensions per passage would be 4,863,616 stored (97.3%), and 768 per passage would be 29,181,696 (584%), so only chunks fit with room to spare. The study extrapolated 27,338 chunks for 40,000 passages; the real corpus came out lower (26,381 for 37,997).

## The free limit is account-wide

The 5M stored-dimension limit counts every index on the account. The live pilot index `efs-passages` holds 3,554 x 768 = 2,729,472. Adding 3,376,768 would reach 6,106,240, over the limit. So the pilot index has to be deleted before the new vectors are inserted. Semantic search is unavailable between the delete and the end of the insert (keyword search is unaffected; the Worker already degrades to keywords on a 503). Do the switch in one sitting, with the new Worker ready to deploy straight after.

## Things the numbers surfaced

1. Vectorize ids must be 64 bytes or fewer. Passage ids in the new volumes reach 81 bytes (480 passages over 64), and 419 of the 26,381 chunk ids (first passage id plus `+N`) are over 64. The pilot-era scheme (chunk id = first passage id + `+N`) cannot be used as is. Use short chunk ids, `c<number>` in file order (at most 6 bytes), and carry the real ids in the map.
2. Chunk membership is always a run of consecutive passages in file order (checked for all 26,381 chunks). The map can therefore be `{"c123": [first_passage_index, count]}` against a passage-id array: 481,283 bytes as JSON, about 138 KB gzipped. Plain lists of passage ids would be several MB.
3. The search eval gold set (10 queries, unreviewed) is not a quality gate for 38,000 passages. `docs/full-corpus-spotcheck.md` has top-5 results for five queries; a human should read it before switch-over.

## Switch-over steps (do not run until approved)

1. Decide which volumes are live (`live` in `data/manifest.json`). The index covers everything embedded; the site only links live passages, so the Worker must drop ids that are not live, or the index must be restricted to live volumes (fewer chunks, so more headroom).
2. Freeze the chunking: `build_chunks(passages, 2000)` over `data/passages/*.jsonl` sorted by file name. Any change to passages or order renumbers `c<number>`; regenerate vectors and map together, never one without the other.
3. Add `python -m fsearch.embed export-chunks` (to write): ndjson of `{"id": "c<n>", "values": [...]}` from the `chunk` rows, plus `site/data/chunks.json` (the map above, with the passage-id array or a pointer to the existing one). Add a check that the ndjson ids and the map keys are identical sets and that every passage appears in exactly one chunk.
4. Back up first: the 768 vectors stay in `data-private/embeddings/embeddinggemma-2-768.jsonl` (git-ignored, local), so the old index can be rebuilt with `fsearch.embed upload`.
5. `npx wrangler vectorize delete efs-passages` (frees 2,729,472 dimensions).
6. `npx wrangler vectorize create efs-chunks-128 --dimensions=128 --metric=cosine`.
7. `npx wrangler vectorize insert efs-chunks-128 --file <ndjson> --batch-size 500`. Insert does not overwrite existing ids; use upsert to change vectors. Verify with `wrangler vectorize info efs-chunks-128` (expect 26,381 vectors, 3,376,768 dimensions).
8. Worker change (`functions/api/semantic.js`, `embedding.json`, `wrangler.toml`):
   - `embedding.json`: `dimensions` 128, `index` `efs-chunks-128`, add `chunk_max_chars` 2000. The query embedding call passes `dimensions: 128` (already driven by `EMBEDDING.dimensions`). Update `tests/test_embedding.py` expectations.
   - `wrangler.toml`: `index_name = "efs-chunks-128"`.
   - `/api/semantic`: query topK 100 chunks, expand each chunk to its passages in document order, cut to 100 passages, return `{ids, scores}` with each passage taking its chunk's score (the study's ordering, `docs/free-tier-study.md`). Load the map as a static asset (or inline in the Worker bundle: 138 KB gzipped).
   - `wrangler.toml`: recalibrate `SEMANTIC_MIN_SCORE` (0.64 was set on the 768-dim pilot index and does not carry over to 128 dims). Re-run the gold queries and the off-topic queries (car engine, stock tips, cake recipe, smartphone battery, football) against the 128-dim index, and pick a floor between the best off-topic top score and the lowest gold rank-10 score. On the pilot index those were 0.619 and 0.678.
   - The client RRF code is unchanged: it still receives a ranked list of passage ids.
9. Test on `wrangler dev --name efs-local`, run the five spot-check queries, then deploy. Roll back by deleting `efs-chunks-128` and re-running steps 6 to 7 of the old setup from the 768 cache (costs no neurons; the vectors are cached).
10. Re-run `python evals/study_free_tier.py` equivalents on the full corpus before relying on the 0.30 recall figure, which was measured on the 3-volume pilot only.

## Cost of this run

Workers AI `embeddinggemma-2`: 2,020 calls, 9,306,813 tokens, 1,433.2 neurons (the dry-run estimate of 11.56M tokens and 1,780 neurons was about 24% high; the character-based estimate is conservative). The run's hard stop was 4,000 neurons. The 68 topic and 10 gold queries were already cached at 128 dimensions. Five spot-check queries cost a few tokens each. One helper call stalled for 400 seconds and was retried by the embedder; no data was lost or duplicated. Per-batch log: `data-private/embed-log.txt` (git-ignored).

## Semantic topic tags for the whole corpus

`data/tags/semantic-full-128.jsonl` and `.meta.json`. Rule: top N chunks per topic AND the global 99th percentile (nearest rank) floor over all 26,381 x 68 chunk-topic cosines, recomputed for this config (floor 0.8088, against 0.6912 for the 768 pilot tags). N scales the pilot's 40 by corpus size: round(40 x 37,997 / 3,554) = 428. N is applied to chunks, not passages, so a topic's 428 chunks expand to about 1.44 times as many passages, a looser filter than the pilot's per-passage rule, as the study noted. A chunk tag is applied to every passage in the chunk.

Result: 11,749 chunk tags become 18,148 passage-topic tags on 10,852 of 37,997 passages. Tags per topic (passages): minimum 1, median 171.5, maximum 765. All 68 topics have tags. The thin ones are `scripture` (1), `friendship` (11), `death` (20), `syriac-church` (20), `silence-solitude` (22), `anger` (26): their definitions score under the floor almost everywhere, so the floor, not N, limits them. The many-tags end (`sin` 765, `pride` 733, `holy-spirit` 692) is set by N. This file is not wired into the build; the live site still reads `data/tags/semantic.jsonl`. As in the study, nothing measures whether these tags are good.
