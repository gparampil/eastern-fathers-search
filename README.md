# Eastern Fathers Search

Live site: https://eastern-fathers-search.gparampil.workers.dev/ (source: https://github.com/gparampil/eastern-fathers-search)

A topical search over the Eastern Church Fathers, built for readers in the Mar Thoma tradition. Type a question, a phrase or a topic and get citable passages from the primary texts, grouped by author, with the match highlighted. The site covers 28 public-domain volumes (36,227 passages, searched as 26,181 chunks of consecutive passages). Search is by meaning (Cloudflare Workers AI embeddings and Vectorize); nothing is generated at query time. A small first-party Cloudflare backend also records usage and topic requests.

## The problem

Laity, study groups, clergy and seminary students want to know what the Eastern Fathers said about a topic: repentance, fasting, the priesthood, baptism. The texts exist, but they are long public-domain volumes of several hundred pages each. Web search sends people to blogs, commentary and summaries, not to the passage itself, so they cannot cite it. Keyword search also misses a passage that discusses a topic in other words: Aphrahat on "pastors" is about the priestly office and never uses the word "priest". Searching by meaning is aimed at that gap.

## Users and jobs to be done

| User | Job to be done |
|---|---|
| Study group leader | Find three or four passages on this week's theme, from more than one Father, with citations to hand out. |
| Parish priest | Check what a Father actually wrote before quoting him in a sermon. |
| Seminary student | Gather primary sources on a topic for an essay, and see how Syriac and Greek Fathers differ. |
| Interested layperson | Browse a topic without knowing which book or Father to open. |

## Non-goals

- Not a doctrinal authority. It finds passages; it does not say what the Church teaches.
- No commentary, summaries or generated answers in v1.
- It never blends traditions into one consensus. Results are grouped by author and every passage keeps its own citation.
- Not a replacement for reading the work. Every result links back to a book, section and paragraph.

## Success metrics

These are targets for v1.1, not measured results. The only number measured so far is the recall table below.

| Metric | Target | How measured |
|---|---|---|
| Recall@10 on a reviewed gold set | at least 0.6 for keyword plus topic | `evals/run.py`, gold set reviewed by a domain reader |
| Tag precision | at least 80 percent of sampled tags judged correct | 200 tags sampled by a domain reader |
| Citation accuracy | 100 percent of sampled results resolve to the printed location | 50 results checked against the printed volume |
| Time to a usable passage | under one minute for a study-group leader | five observed sessions |

## The core design decision

AI is used to rank and file real passages, never to write. Two places:

- Build time, offline: embeddings of every chunk and topic file the 40 closest chunks under each topic (`data/tags/semantic-chunks.jsonl`, committed, no global floor). `verify` and CI read those committed tags and never call the network. The chunk is the unit of everything on the site: one result is one card is one chunk (consecutive passages of one author, work and unit, up to 2,000 characters), numbered by `fsearch.chunk.corpus_chunks()`.
- Query time: the visitor's search text is embedded by Workers AI and compared with the 128-dimension chunk vectors in Vectorize, which returns the ids (`c<n>`) of the nearest chunks; an author filter is a Vectorize metadata filter, and a topic filter ranks that topic's 40 chunks by cosine in the Worker. The browser fetches only the small static shards (`site/data/p/<k>.json`, 16 chunks each) that hold the cards it is drawing and shows them in that order. No text is generated, so there is nothing to hallucinate and every result is real text with its citation. The browser never downloads the whole corpus (about 48 MB as text).

What stays deterministic: the keyword index, the keyword tags, and the whole evaluation of the v1 modes, which are kept for measurement. The search box itself is meaning-only (owner decision, 2026-12-12). If the semantic call fails, is slow or is rate limited, the page says search is unavailable and offers Retry; it does not fall back to word matching.

- Cost: each semantic search is one embedding of a short text (a few dozen tokens, 154 neurons per million tokens) and one Vectorize query, well inside the free allocation at pilot traffic, and the endpoint has its own rate limit.
- Safety: a visitor's text goes to an embedding model, which returns numbers, not instructions; no model output is shown. Text with an @ sign, long numbers, a phone number or a web address is never sent.
- Testability: the browser logic (when a search counts, which queries are rejected, how errors are told apart from zero results) is unit-tested. Semantic results depend on a hosted model and an approximate index, so they are evaluated offline against brute-force cosine and spot-checked against the live index (see Evaluation).
- Trust: every tag a model proposes is checked against a fixed vocabulary, and the tag rule (the 40 closest chunks per topic, no floor, because cosines are not comparable across topics) was fixed before it was evaluated. Topic membership on the site comes from meaning tags only; the evals still compare keyword, meaning and union tags.

## What version 1 contains

- Rights gate that decides which source volumes may be built, with a hard block on private material.
- 28 public-domain volumes (see `docs/corpus-status.md` and the Sources page): the Ante-Nicene Fathers volumes 1, 2, 4 to 7 and 9, Chrysostom's homilies (NPNF 1, volumes 9 to 14), NPNF 2 volumes 1, 3, 4, 5, 7, 8 and 13, Cyril of Alexandria on John and Luke, Eusebius's Proof of the Gospel, Isaac of Nineveh and Narsai. 36,227 passages in 26,181 chunks, by 43 authors. John of Damascus is held back while its rights are reviewed.
- 68 topics in `topics.yaml`, each with a definition and cue words. A rule-based tagger tags 54 percent of passages with at least one topic. A second, offline pass files chunks by meaning (embeddings at 128 dimensions, the 40 closest chunks per topic): 2,720 tags in `data/tags/semantic-chunks.jsonl`. Topic pages, topic counts and the topic filter on the site use only these meaning tags (owner decision, 2026-12-12). The keyword tags, the pilot-era passage tags (`data/tags/semantic.jsonl`, 768 dimensions) and the union stay in the evals for measurement, and the evals (`evals/run.py`, `gold.yaml`, `baseline.json`) cover the three pilot volumes only: `python -m fsearch.index --eval` builds their word index into `build/eval`.
- A static site: search by meaning (`/api/semantic`; no word matching in the search box), a "Topics in these results" filter (counted in the browser from `topic_passages` in `site.json`, over the up to 30 results), author filter, and one page per topic with passages side by side by author.
- Quarantine (temporary): the text that is still scanned (Cyril on Luke vol. 1 Sermons 66-80, Luke vol. 2 and Narsai) contains garbled passages. Cyril on John, Luke vol. 1 Sermons 1-65 and Eusebius's Proof of the Gospel now come from the tertullian.org transcriptions (`fsearch/textsources.py`, NOTICE), which `fsearch.split` leaves alone. A passage with 3 or more matches of the pattern `[\ufffd#*^\\|~<>{}_@=]|Digitized|Google` is "garbled", and a chunk with any garbled passage is hidden from readers: 116 chunks (228 passages), listed as sorted chunk numbers in `functions/_lib/quarantine.json` (written by `python -m fsearch.index` or `python -m fsearch.quarantine`, which also prints a per-volume report). The Worker drops them from every `/api/semantic` answer before the rescore (an editor pin cannot bring one back), `fsearch.index` leaves them out of `topic_passages` (so out of `site.json`, topic pages and the topic counts), and the Sources page and the admin dashboard say so. Chunk numbers, the corpus version and the vector index are unchanged. To lift it: replace the volume texts with clean ones and rebuild (`python run_all.py verify`; a volume with no garbled passage drops out by itself), or empty `VOLUMES` in `fsearch/quarantine.py` and rebuild (the build rewrites `quarantine.json`, so editing the file by hand does not stick). Details in `docs/architecture.md`.
- A seed evaluation set of 10 queries.

### Evaluation, seed set

Ten queries, expected passages chosen by reading, not by running the search. Recall@10, macro average:

| Method | Recall@10 |
|---|---|
| Keyword search | 0.25 |
| Topic filter, top 10 by tag evidence | 0.29 |
| Topic filter, any rank (is the passage tagged at all) | 0.56 |

The meaning-based modes were added afterwards and are kept apart, in `evals/results-semantic.json`. Same ten queries, recall@10, macro average:

| Method | Recall@10 |
|---|---|
| Semantic search alone (brute-force cosine, top 10) | 0.32 |
| Hybrid, keyword and semantic fused with RRF, top 10 | 0.30 |
| Union topic filter (keyword and semantic tags), top 10 | 0.29 |
| Union topic filter, any rank (is the passage tagged at all) | 0.69 |

Read these as direction, not as a result: n = 10, the set is unreviewed by a domain reader, and one query can move a macro average by up to 0.1. What the numbers do say: meaning-based tagging raises topic coverage from 0.56 to 0.69 without losing any of the keyword tags; semantic search alone is a little above keyword search (0.32 against 0.25) and fusing it with keywords did not beat it on this set. The union topic filter at top 10 is unchanged at 0.29 because keyword-tagged passages are listed first. The tag rule was fixed before any of these were computed. Semantic and hybrid need the git-ignored vectors, so they are skipped in CI.

The first three rows above are low on purpose: the gold set includes passages that discuss a topic without its keyword ("humbleness of mind" for humility, "put on a body" for incarnation). The gap between 0.25 and 0.56 is the case for better tagging in v1.1. The gold set is a seed set, to be reviewed by a domain reader.

## Run it

Python 3.10 or newer and no installs for the site and search. Node is optional and used by the redaction parity test, the JavaScript unit tests and the local Cloudflare dev server.

```
python run_all.py verify          # rebuild index from committed data, run tests and evals
python -m http.server -d site     # static preview at http://localhost:8000; events and requests need `npm run dev` instead
```

To rebuild from the source corpus (not in this repository):

```
python run_all.py build --source /path/to/folder/of/txt-and-meta-yaml
python -m fsearch.tag estimate --source /path/to/folder    # token count for the full corpus
python -m fsearch.tag llm                                   # writes request files only; calls no API
```

To refresh the meaning-based pieces (owner's machine, spends a little Workers AI allowance; `verify` never does this):

```
cd tools/embedder && npx wrangler dev --port 8812      # helper Worker; leave it running, stop it afterwards
python -m fsearch.embed run                            # embeds the chunks (128 dims, up to 2,000 characters) into data-private/ (git-ignored, resumable)
python -m fsearch.semantic chunk-tags                  # writes data/tags/semantic-chunks.jsonl and its meta file
python -m fsearch.embed export-chunks --out data-private/vectors-chunks-128.ndjson   # checked against the cache; 26,181 rows
python -m fsearch.index                                # rewrites site/data and functions/_lib/corpus.json (commit the latter)
```

The Vectorize index, its author metadata index (before any insert) and the first load are in [docs/full-corpus-index-plan.md](docs/full-corpus-index-plan.md), which also has the rollback to the 768-dimension passage index.

How it works is in [docs/architecture.md](docs/architecture.md).

## Live site and hosting

https://eastern-fathers-search.gparampil.workers.dev/ as a Cloudflare Worker with static assets (Worker `eastern-fathers-search`). Paths in `site/` stay relative, so the same files also work on localhost. A search lives in the address (`?q=fasting&topic=fasting&author=...`), so a link shares the search, and a link with those parameters runs it on load.

How it is served (all declared in `wrangler.toml`):

| Piece | Value |
|---|---|
| Worker entry | `src/worker.js`, a thin router over the handlers in `functions/` |
| Static assets | the `site/` folder, binding `ASSETS`; `site/_headers` still applies to static files, `site/.assetsignore` lists files not to upload |
| Worker runs first for | `/api/*`, `/admin`, `/admin/*`; everything else is served straight from assets |
| D1 binding | `DB` (database `efs`) |
| Workers AI binding | `AI` (embeds the visitor's query; model and dimensions in `embedding.json`) |
| Vectorize binding | `VECTORIZE` (index `efs-chunks-128`, 128 dimensions, cosine; one vector per chunk, metadata `author`) |
| Build (Workers Builds) | build command `python run_all.py verify`, deploy command `npx wrangler deploy` |

The Worker puts the same security headers as `site/_headers` on its own responses, because `_headers` does not cover responses built by code.

`ci.yml` still runs the Python tests, the evals and `node --test` on every push.

## Analytics and requests

Everything is first party. The browser sends events to the site's own Worker, which write to a D1 (SQLite) database named `efs`. No third-party analytics script is loaded.

What is recorded (see also `site/privacy.html`):

- `events`: a search (normalised, redacted term, result count, zero-result flag), an opened passage (id, plus the topic it was read under when there is one), a filter use (topic or author), each with the page path. A topic page visit (`/topics/<id>`) and a topic arriving in the address of the search page are recorded as a `filter` event with type `topic`, so browsing shows up beside searching; a topic click on the search page keeps page `/`. Searches are sent on Enter or after 1.5 seconds idle on three or more characters, never per keystroke.
- `events` also holds `view` rows (`migrations/0005_views.sql`): one per page load, sent by `site/analytics.js` on every public page and never on `/admin`. A view keeps only the page path and the same country, region and city as any event; no referrer, user agent, screen size, identifier, cookie or local storage. Migration 0005 rebuilds the `events` table because SQLite cannot widen a CHECK constraint (ids and both indexes are kept). The admin dashboard shows page views for 30 days, views per day, most viewed pages, and views against other actions by country and place. The retention job deletes views with every other event.
- `requests`: the text from a request form (`box`; the same form appears on the home page, under the results, on the Sources page and on a zero-result search) or the one-click Request button on a zero-result search (`zero-result`), plus a triage status (`new`, `planned`, `done`, `declined`). At most five per page load. The page says "Thanks, request noted." only after a 2xx answer; otherwise "Couldn't send the request." and a pre-filled GitHub issue link (`.github/ISSUE_TEMPLATE/topic-request.yml`, label `topic-request`).
- Timestamps are UTC, cut to the hour; events and requests older than 12 months are deleted daily by a scheduled job. Each event and request also records the country, region and city Cloudflare derives from the connection (`migrations/0002_geo.sql`). No IP address, user agent, cookie or other identifier is stored (`migrations/0001_init.sql`).

Redaction: a text containing an @, six or more digits in a row, a phone number written with spaces, dashes or brackets (eight or more digits once separators are removed), or a URL or domain is stored as `[redacted]`. The rule exists three times: `fsearch/redact.py`, `site/analytics.js` (browser, defence in depth) and `functions/_lib/redact.js` (server, the one that counts). `tests/test_redact.py` runs all three on the same samples.

Abuse guard: each Function keeps a per-isolate, in-memory token bucket keyed by SHA-256 of the connecting IP, the UTC date and a random per-isolate salt. Nothing is persisted and the address is never held. This is a speed bump only; isolates are many and short-lived. Real rate limiting is a Cloudflare WAF rule (setup step 9).

Endpoints:

| Path | Method | Purpose |
|---|---|---|
| `/api/event` | POST JSON | one event; 204 (also for a body over 2 KB, which is ignored), 400, 405, 415 (content-type not `application/json`), 429 |
| `/api/request` | POST JSON `{text, source}` | one request; 201 `{ok:true}`; 415 for a content-type other than `application/json` |
| `/api/feedback` | POST JSON `{q, passage_id, vote: "up"\|"down", chunk?, score?}` | a helpfulness vote with the chunk (`c<n>`) and the match score it had (0 to 1); 400 for a bad chunk or score; 204 (also for an oversize body), 400, 405, 415, 429 (30, refilling 1 per 2 s). No geography stored |
| `/api/report` | POST JSON `{passage_id, reason, note?, q?, topic?, chunk?}` | a problem report; 201 `{ok:true}`, 400, 405, 413, 415, 429 (5, refilling 1 per 12 s). No geography stored |
| `/api/semantic` | GET `?q=` (2 to 200 characters) | ids and cosine scores of the passages nearest in meaning, `{ids, scores}`: the nearest 100, minus any scoring below `SEMANTIC_MIN_SCORE` (0.80 by default; an empty list is a normal 200 answer). The page shows the 10 best first and "Show more" up to 30, after its author and topic filters; 400 (bad or sensitive text), 405, 429, 503 (binding missing, error or over 5 s). Sends a `Server-Timing: ai;dur, vec;dur, total;dur` header (durations only). Nothing is stored; its own rate-limit bucket (30, refilling 1 per 4 s) |
| `/api/rules` | GET | the editorial rules the page applies to a topic browsed without a query: `{hide: [n], topic_hide: {topic: [n]}, topic_pin: {topic: [n]}, v}`, chunk numbers only (never a search wording, synonym or note); `Cache-Control: public, max-age=60`; 405, 429 (60, refilling 1 per second) |
| `/admin/` | GET | dashboard (`site/admin/`), noindex, not in the sitemap, `Disallow: /admin` in robots.txt |
| `/admin/api/stats` | GET | top searches (7 and 30 days), zero-result searches, requests, opened passages, filter use, daily search counts, plus topic activity (chosen, page visits, opened), daily activity (searches, topic views, opens) and activity by country and place across all event kinds, with `topic_views_30d`, `opens_30d` and `views_30d` in the totals, `top_pages` (page views, 30 days) and `views`/`actions` per country and place |
| `/admin/api/request-status` | POST `{id, status}` | triage a request; 415 for a content-type other than `application/json` |
| `/admin/api/feedback` | GET | helpfulness votes grouped by search and passage (200) and problem reports (200, newest first) |
| `/admin/api/report-status` | POST `{id, status}` | triage a problem report (new, done, declined) |
| `/admin/api/digest` | GET | suggestions computed on request: down-voted and up-voted passages (by distinct day), weak searches, new reports by reason, the cut-off check, frequent searches, and all rules |
| `/admin/api/rules` | POST `{action: "create"\|"deactivate"\|"activate"\|"topic-request", ...}` | make, undo or restore an editorial rule (hide, pin, synonym), or queue a frequent search as a topic request; 409 for a duplicate of an active rule; same Access, same-origin and JSON checks as the other admin writes |

Everything under `/admin` is protected twice: a Cloudflare Access application on `admin*`, and `functions/admin/_middleware.js` (run first by `src/worker.js` for every `/admin` path, static files included) plus each admin function verifying the `Cf-Access-Jwt-Assertion` token (RS256, WebCrypto, certs from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, cached in the isolate, `aud` and issuer checked). If `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty or missing the answer is 503 "admin not configured"; it never falls open.

Retention and headers: `src/worker.js` has a `scheduled` handler (cron `17 3 * * *` in `wrangler.toml`) that deletes events and finished requests (`done`, `declined`) older than 365 days. Every Worker response carries a CSP, `X-Frame-Options`, HSTS, Permissions-Policy and COOP; `docs/headers-for-site.txt` holds the matching block for static files (`site/_headers`). The full review is in `docs/security-and-legal.md`.

### Feedback loop

Votes and reports now carry the chunk (`c<n>`), and a vote the match score it had, so the admin page can act on them. `/admin/` opens with a Suggestions section computed from the last 30 days (votes counted by distinct day, so ten clicks on one day are one):

- Passages voted not helpful: "Hide for this search" or "Hide everywhere". Passages voted helpful: "Pin for this search".
- Weak searches (no results, or fewer than 3): "Add synonym" saves a term and what to also search for. Searches repeated on three or more days: "Suggest as topic" adds a request (a new topic still needs an offline rebuild).
- New problem reports: "Hide everywhere" beside done and declined. A form pins or hides one passage inside one topic.
- A table of voted passages by match score near the 0.80 cut-off with one sentence on whether to raise it. No button changes the cut-off.

Rules live in the `rules` table (`migrations/0004_rules.sql`): editorial, no visitor data, never deleted by retention, undone rules kept as inactive. `/api/semantic` reads them through a 60-second cache, so a change reaches search in about a minute; synonyms are added to the text that is embedded (still one Workers AI call), hides and pins are applied after the cut-off, and a pinned passage is rescored and stays first even below it. A search rule matches the normalised wording exactly (lower-case, spaces collapsed, 80 characters at most). A topic opened without a query is ranked in the browser, so the page also fetches `/api/rules` and applies topic hides and pins itself. A rule stores the corpus version it was made for and shows "made for an older build: check" after a rebuild changes chunk numbers.

The ingest backlog is the Requests table and the zero-result searches in the dashboard.

## Local development

Needs Node 20 or newer. Everything installs into the project (`node_modules`).

```
npm install                        # wrangler, the only dependency
npm run db:migrate:local           # creates the local D1 database under .wrangler/ (git-ignored)
npm run dev -- --name efs-local    # wrangler dev --port 8811; run `python run_all.py verify` first so site/data exists.
                                   # AI and Vectorize have no local simulation: /api/semantic calls Cloudflare's real services with your
                                   # `wrangler login` and uses a little free allocation; D1 stays local. The --name matters: the
                                   # remote-bindings proxy for a worker called eastern-fathers-search is behind Access and is refused.
                                   # Through the proxy a search takes 2 to 5 seconds, so the page shows a "Finding passages" spinner meanwhile
                                   # (the browser waits up to 6 s). Production measured a median of about 1.2 s, with occasional 3 s and cold 6 to 8 s calls;
                                   # read the Server-Timing header to see where the time goes.
node --test                        # JavaScript unit tests, no dependencies
```

`wrangler.toml` carries the `database_id` of the real `efs` D1 database. The Access variables are set in `[vars]` (bare team host `late-cake-9c1d.cloudflareaccess.com` plus the AUD tag), so `/admin` locally answers 403 without a token instead of 503.

## One-time Cloudflare setup (owner)

Steps 1 to 3 are done; the repository is public.

1. Create the empty GitHub repository `gparampil/eastern-fathers-search` and push this one to it.
2. Create the database. In a terminal in this folder run `npx wrangler login`, then `npx wrangler d1 create efs`. Copy the `database_id` it prints into `wrangler.toml`, replacing the existing value. (Or dashboard, Storage & databases, D1, Create database, name `efs`, and copy its ID.) Commit and push the change, so the first deploy has the real id.
3. Apply the schema to the real database: `npx wrangler d1 migrations apply efs --remote`.
4. Deploy once from your machine: `python run_all.py verify` (builds `site/data`, topic pages, sitemap and robots; runs tests and evals), then `npx wrangler deploy`. This creates the Worker `eastern-fathers-search` with the `DB` binding and the static assets, at https://eastern-fathers-search.gparampil.workers.dev/. Check that `/` loads and `/admin/` is refused (503 if the Access variables are empty, 403 without a token once they are set).
5. Git auto-deploy: dashboard, Workers & Pages, the Worker `eastern-fathers-search`, Settings, Builds, Connect. Choose GitHub, account `gparampil`, repository `eastern-fathers-search`, branch `main`. Build command `python run_all.py verify`, deploy command `npx wrangler deploy`. (The build image has Python 3.14 and Node 24; the build needs Python 3.10 or newer.) Each push to `main` then builds and deploys.
6. Zero Trust dashboard (one.dash.cloudflare.com), Access, Applications, Add an application, Self-hosted. Application name `efs admin`. Add the hostname `eastern-fathers-search.gparampil.workers.dev`: the whole site while testing, then path `admin*` only after launch (also add a second destination with path `admin/*` if the form asks for it). Add a policy: Action Allow, Include, Emails, your own address. Save. Preview URLs, if you enable them, are separate hostnames and need their own application, or leave them off.
7. Open the new application, Overview, and copy the Application Audience (AUD) Tag. Your team domain is shown under Zero Trust, Settings, Custom Pages, or is the `<team>.cloudflareaccess.com` hostname on the login page.
8. (Done for this deployment.) Put both in `wrangler.toml` under `[vars]`: `ACCESS_TEAM_DOMAIN = "<team>.cloudflareaccess.com"` and `ACCESS_AUD = "<the AUD tag>"`. Commit and push; Workers Builds redeploys (or run `npx wrangler deploy`). Visit https://eastern-fathers-search.gparampil.workers.dev/admin/, sign in, and the dashboard loads. (Neither value is a secret; the AUD tag appears in every token.)
9. Optional, recommended: dashboard, your domain's Security, WAF, Rate limiting rules (a `workers.dev` site has no zone of its own; on a custom domain use this): Create rule. If incoming requests match: URI Path equals `/api/event` or `/api/request` (Method POST), and a second rule for `/api/semantic` (Method GET, 30 per 1 minute, since each call spends a little Workers AI allowance). Counting characteristic: IP. Requests: 20 per 1 minute (use 5 per 10 minutes for a separate rule on `/api/request`). Action: Block, duration 10 minutes. Without a custom domain the in-isolate guard is the only limit.
10. Optional page views: dashboard, Analytics & Logs, Web Analytics, Add a site, enter the hostname, choose the JS snippet option, and copy the `token` value. Put it in `site/config.js` as `cfBeaconToken`, commit and push. Leave it empty to load nothing.

Database size is small: at a few thousand searches a day D1's free tier is ample. To see the raw rows: `npx wrangler d1 execute efs --remote --command "select * from requests order by id desc limit 20"`.

## Roadmap

| Version | Scope |
|---|---|
| v1 | Keyword and topic search over three public-domain volumes. Rule-based tags. (Superseded.) |
| v1 pilot, meaning-based | Search by meaning only (Workers AI embeddings, Vectorize), and semantic topic tags, over the three pilot volumes, evaluated on the seed set. |
| v1.1 (this, once deployed) | All 28 volumes: 128-dimension chunk vectors, static chunk shards, author and topic filters on the server. |
| v1.2 | Topic tags sampled by a domain reader before they are trusted; the gold set extended beyond the three pilot volumes. |
| v2 | Cited answers, behind a small server with a spend cap. A verbatim-quote verifier checks that every quoted sentence appears in the cited passage, and drops the answer if not. |
| Later | Church documents, only with written permission from the copyright holder. |

## Known limits of v1

- Translations are 19th-century English. Wording such as "thou" and "Ghost" is searched as written.
- Highlighting of query words in an excerpt uses a crude stemmer (about ten rules). It is cosmetic and does not affect which passages are found.
- The source text is a PDF and web conversion. Hyphenated line breaks are repaired by rule, and a few compounds may be joined wrongly.
- Section numbers follow the printed volume. Where the source dropped a number (Statues, Homily 15 has no section 5), the passage keeps the printed numbers it has.
- In the Ephrem volume the headings of Nativity Hymns XV to XIX are missing from the source file. The splitter starts a new hymn wherever stanza 1 follows a later stanza, so they are cited as Hymns 15 to 19; a reader should confirm the boundaries.
- Only five letter headings were found for the letters to Olympias, though the volume introduction speaks of seventeen; some may be unheaded and merged.
- Epiphany hymn titles and the hymn refrains are not indexed.

## Layout

```
fsearch/        rights, split, tag, index, quarantine, search, redact, build_pages, fuse, embedding (standard library only); embed and semantic (build time; numpy used if present)
topics.yaml     controlled vocabulary
data/           manifest.json (public), passages/ (committed passage data, 28 volumes), tags/
site/           index.html, privacy.html, search.js, request.js, analytics.js, config.js, style.css, _headers, admin/ (data/ with site.json and the shards in p/, topic pages, sources.html, sitemap.xml and robots.txt are generated)
src/worker.js   Worker entry: routes /api and /admin to the handlers, everything else to the static assets
functions/      request handlers (Pages-style onRequest modules, called by the Worker): api/ (public), admin/ (Access-protected), _lib/ (redact, validate, rate limit, Access JWT)
migrations/     D1 schema
tests/js/       node --test unit tests for the Functions
evals/          gold.yaml, run.py, baseline.json (v1 modes), results-semantic.json (semantic modes, written locally)
embedding.json  model, dimensions, prefix templates and index name, read by Python and by the Worker
tools/embedder/ build-time helper Worker (local only, never deployed) that forwards texts to Workers AI
docs/           architecture.md
tests/          unittest suite
```

## Rights

Code is MIT licensed. The bundled texts are public-domain translations; see [NOTICE](NOTICE).

Type: EB Garamond, self-hosted in `site/fonts/` under the SIL Open Font License (licence in `site/fonts/OFL.txt`). The site makes no external requests for fonts.

Home page and link preview image: Leaf from the Epistle to the Hebrews, Byzantine, 1101, scribe Joannes Koulix. The Metropolitan Museum of Art, 1991.232.15, Open Access (CC0).

Jurisdiction: the translations are 19th and early 20th century, and the translators died long ago. They are in the public domain under US rules and under India's life-plus-60 rule. The rights gate's 1930 cutoff on edition year is a conservative build check, not the legal test.

Outside the United States: see the rights reasoning in [docs/security-and-legal.md](docs/security-and-legal.md). John of Damascus, The Orthodox Faith (a 1958 translation) is excluded pending a rights review.
