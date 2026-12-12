# Roadmap

Read this first in a new session. Owner decisions: Cloudflare stays on the free plan; each Claude session is one package, using no more than about 30% of the owner's Claude allowance; the Latin West writers are excluded; visitor country, region and city are logged.

## Decisions

- 2026-12-12: the search box is meaning-only. It sends the query to `/api/semantic` and shows nothing else: no word matching, no fusion with a keyword list, no fallback. If the service fails the page says search is unavailable and offers Retry. The keyword and hybrid modes stay in the Python eval harness for measurement only. `site/data/index.json` (the word index) is still built for the evals and the topic-page build but is excluded from the deployed assets by `site/.assetsignore`; the browser reads `site/data/site.json` (60 KB) and `passages.json`.

- 2026-12-12: topic pages, topic counts and the topic filter use the semantic tags only (`data/tags/semantic.jsonl`, top 40 per topic above the global 99th-percentile floor). `data/tags/keyword.jsonl` and the keyword and union modes stay in the evals. `index.json` keeps the union lists; `site.json` and the topic pages use `topic_semantic`. Topics with no semantic passages keep a page that says "No passages filed yet" and are left out of the home grid and the topic filter.

## Done (2026-12-11 to 12)

| Package | Result |
|---|---|
| 0. Meaning search on the 3 pilot volumes | Live behind Access. Workers AI EmbeddingGemma 2 at 768 dims, Vectorize `efs-passages`, RRF fusion with keyword search. Recall@10 on n=10: kw 0.25, semantic 0.32, hybrid 0.30; topic coverage 0.56 → 0.69. |
| Latency | Late meaning results merge in place; `Server-Timing` header. Worker time 0.4 to 0.9 s. |
| 1. Analytics | Country, region and city from `request.cf` (migration 0002, applied remotely); a search is counted once it is finished. |
| Free-tier study | `docs/free-tier-study.md`: 128 dims with chunks of up to 2,000 chars keeps most of the recall and fits the free limits. |
| Full corpus staged | 37,997 passages from 28 volumes (`docs/corpus-status.md`); only the 3 pilot volumes are live. Excluded authors are listed in `data/excluded-authors.yaml`. |
| Full corpus embedded | 26,381 chunks at 128 dims, cached in `data-private/` (1,433 neurons). Tags in `data/tags/semantic-full-128.jsonl`. Switch-over plan in `docs/full-corpus-index-plan.md`. |
| 3. Design mockups | `mockups/index.html`, waiting for the owner's approval. |

## For the owner to review

1. The design mockups (`mockups/index.html`).
2. **John of Damascus, *Orthodox Faith*.** This looks like the 1958 Catholic University of America translation, which is not public domain. It is skipped, and its metadata needs correcting in btb.
3. The splitter's judgement calls (`docs/corpus-status.md`):
   - Constantine's Oration is dropped.
   - The apocrypha in ANF-09 are dropped.
   - Origen's De Principiis, which survives in Rufinus's Latin, is kept.
4. The full-corpus spot check (`docs/full-corpus-spotcheck.md`). "Prayer of the heart" is weak.
5. The gold set (`evals/gold.yaml`). There are only 10 questions and they are unreviewed, and they cover the pilot volumes only.
6. Topic descriptions in `topics.yaml`, which are drafts. `scripture` gets only 1 meaning tag across the full corpus.

## Next packages (one per session)

| # | Package | Notes |
|---|---|---|
| 2 | Sources page | Build it in the approved design. Data is in `data/manifest.json` and `data/excluded-authors.yaml`. |
| 4 | Build the approved design | |
| 5 | Serve passage text and metadata from the server (D1 or static shards) | Needed before the full corpus can go live: the browser now downloads all of `passages.json` (4.3 MB for 3 volumes), which would be about 54 MB for the full corpus. Decision 2026-12-12: the search box is meaning-only, so there is no server-side keyword search to build. |
| 6 | Index switch-over | Follow `docs/full-corpus-index-plan.md`. Delete `efs-passages` first, because the 5M stored-dims limit is account-wide. Short chunk ids, because some ids are over 64 bytes. |
| 7 | Make the full corpus live | Run the evals on it, and extend the gold set to the new volumes. |
| 10 | Launch | Narrow Access to `/admin*`, which creates a new AUD tag. Clear the test rows, make the repo public, draft the LinkedIn post. |

Free limits to check before each package: Workers AI 10k neurons a day; Vectorize 5M stored and 30M queried dims a month; D1 5M rows read a day; Workers 100k requests a day.

## Legal and security items left for launch (from the 2026-12-12 review)

Review record: `docs/security-and-legal.md`. Done: strict security headers (CSP, framing, HSTS), JSON-only POSTs, timestamps to the hour, 12-month automatic deletion (daily cron), privacy page rewrite, legal footer, non-US rights note.

1. **Contact route.** Done 2026-12-12: George P, gparampil@hotmail.com, on the privacy page, footer and Sources page.
2. **GitHub issue fallback.** Done 2026-12-12: the repo is public, so the pre-filled issue link works (GitHub asks visitors to sign in).
3. **Translator dates.** Resolved 2026-12-12: Stopford and Johnston translated for the 1898 NPNF2-13 volume. To be in copyright under life-plus-70 they would have had to die in 1956 or later, decades after working as adult scholars. The texts are public domain in the US regardless, and the copyright contact handles any claim.
4. **Rate limits.** These are per-isolate only (there is no WAF on workers.dev). On the free plan, abuse can only exhaust the daily allowance; it cannot create a bill.
