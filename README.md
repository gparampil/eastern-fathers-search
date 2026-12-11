# Eastern Fathers Search

Live site: https://eastern-fathers-search.gparampil.workers.dev/ (source: https://github.com/gparampil/eastern-fathers-search)

A topical search over the Eastern Church Fathers, built for readers in the Mar Thoma tradition. Type a topic or a word and get citable passages from the primary texts, grouped by author, with the match highlighted. Version 1 is a static site over three public-domain volumes. Search runs in the browser with no server and no AI at query time; a small first-party Cloudflare backend only records usage and topic requests.

## The problem

Laity, study groups, clergy and seminary students want to know what the Eastern Fathers said about a topic: repentance, fasting, the priesthood, baptism. The texts exist, but they are long public-domain volumes of several hundred pages each. Web search sends people to blogs, commentary and summaries, not to the passage itself, so they cannot cite it. Keyword search also misses a passage that discusses a topic in other words: Aphrahat on "pastors" is about the priestly office and never uses the word "priest".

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

AI is used at build time, offline. At query time the product is deterministic: an inverted index and a topic table, searched in the visitor's browser.

- Cost: zero per query.
- Safety: nothing for a visitor's query to hijack, because no model reads it.
- Testability: the same query always returns the same list, so recall is measurable and regressions fail CI.
- Trust: every tag a model proposes is checked against a fixed vocabulary and a reviewed sample before it ships.

The cost of this choice is that search cannot understand a paraphrase. Semantic search is on the roadmap, behind a server, once the evaluation set can show whether it helps.

## What version 1 contains

- Rights gate that decides which source volumes may be built, with a hard block on private material.
- Three pilot volumes: Chrysostom (On the Priesthood, Homilies on the Statues and others), Basil (On the Holy Spirit, Hexaemeron, Letters), Ephrem and Aphrahat (Nisibene, Nativity and Epiphany hymns, Select Demonstrations). 3,554 passages.
- 68 topics in `topics.yaml`, each with a definition and cue words. A rule-based tagger tags 54 percent of passages with at least one topic.
- A static site: keyword search, topic filter, author filter, and one page per topic with passages side by side by author.
- A seed evaluation set of 10 queries.

### Evaluation, seed set

Ten queries, expected passages chosen by reading, not by running the search. Recall@10, macro average:

| Method | Recall@10 |
|---|---|
| Keyword search | 0.25 |
| Topic filter, top 10 by tag evidence | 0.29 |
| Topic filter, any rank (is the passage tagged at all) | 0.56 |

These are low on purpose: the gold set includes passages that discuss a topic without its keyword ("humbleness of mind" for humility, "put on a body" for incarnation). The gap between 0.25 and 0.56 is the case for better tagging in v1.1. The gold set is a seed set, to be reviewed by a domain reader.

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
| Build (Workers Builds) | build command `python run_all.py verify`, deploy command `npx wrangler deploy` |

The Worker puts the same security headers as `site/_headers` on its own responses, because `_headers` does not cover responses built by code.

`ci.yml` still runs the Python tests, the evals and `node --test` on every push.

## Analytics and requests

Everything is first party. The browser sends events to the site's own Worker, which write to a D1 (SQLite) database named `efs`. No third-party analytics script is loaded.

What is recorded (see also `site/privacy.html`):

- `events`: a search (normalised, redacted term, result count, zero-result flag), an opened passage (id), a filter use (topic or author), each with the page path. Searches are sent on Enter or after 1.5 seconds idle on three or more characters, never per keystroke.
- `requests`: the text from the "Missing a topic or a source?" box (`box`) or the one-click Request button on a zero-result search (`zero-result`), plus a triage status (`new`, `planned`, `done`, `declined`). At most five per page load. The page says "Thanks, request noted." only after a 2xx answer; otherwise "Couldn't send the request." and a pre-filled GitHub issue link (`.github/ISSUE_TEMPLATE/topic-request.yml`, label `topic-request`).
- Timestamps are UTC, cut to the minute. No IP address, user agent, cookie or other identifier is stored (`migrations/0001_init.sql`).

Redaction: a text containing an @, six or more digits in a row, a phone number written with spaces, dashes or brackets (eight or more digits once separators are removed), or a URL or domain is stored as `[redacted]`. The rule exists three times: `fsearch/redact.py`, `site/analytics.js` (browser, defence in depth) and `functions/_lib/redact.js` (server, the one that counts). `tests/test_redact.py` runs all three on the same samples.

Abuse guard: each Function keeps a per-isolate, in-memory token bucket keyed by SHA-256 of the connecting IP, the UTC date and a random per-isolate salt. Nothing is persisted and the address is never held. This is a speed bump only; isolates are many and short-lived. Real rate limiting is a Cloudflare WAF rule (setup step 9).

Endpoints:

| Path | Method | Purpose |
|---|---|---|
| `/api/event` | POST JSON | one event; 204 (also for a body over 2 KB, which is ignored), 400, 405, 429 |
| `/api/request` | POST JSON `{text, source}` | one request; 201 `{ok:true}` |
| `/admin/` | GET | dashboard (`site/admin/`), noindex, not in the sitemap, `Disallow: /admin` in robots.txt |
| `/admin/api/stats` | GET | top searches (7 and 30 days), zero-result searches, requests, opened passages, filter use, daily search counts |
| `/admin/api/request-status` | POST `{id, status}` | triage a request |

Everything under `/admin` is protected twice: a Cloudflare Access application on `admin*`, and `functions/admin/_middleware.js` (run first by `src/worker.js` for every `/admin` path, static files included) plus each admin function verifying the `Cf-Access-Jwt-Assertion` token (RS256, WebCrypto, certs from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, cached in the isolate, `aud` and issuer checked). If `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty or missing the answer is 503 "admin not configured"; it never falls open.

The ingest backlog is the Requests table and the zero-result searches in the dashboard.

## Local development

Needs Node 20 or newer. Everything installs into the project (`node_modules`).

```
npm install                        # wrangler, the only dependency
npm run db:migrate:local           # creates the local D1 database under .wrangler/ (git-ignored)
npm run dev                        # wrangler dev --port 8811; run `python run_all.py verify` first so site/data exists
node --test                        # JavaScript unit tests, no dependencies
```

`wrangler.toml` carries the `database_id` of the real `efs` D1 database. The Access variables are set in `[vars]` (bare team host `late-cake-9c1d.cloudflareaccess.com` plus the AUD tag), so `/admin` locally answers 403 without a token instead of 503.

## One-time Cloudflare setup (owner)

Steps 1 to 3 are done; the repository is private until launch.

1. Create the empty GitHub repository `gparampil/eastern-fathers-search` and push this one to it.
2. Create the database. In a terminal in this folder run `npx wrangler login`, then `npx wrangler d1 create efs`. Copy the `database_id` it prints into `wrangler.toml`, replacing the existing value. (Or dashboard, Storage & databases, D1, Create database, name `efs`, and copy its ID.) Commit and push the change, so the first deploy has the real id.
3. Apply the schema to the real database: `npx wrangler d1 migrations apply efs --remote`.
4. Deploy once from your machine: `python run_all.py verify` (builds `site/data`, topic pages, sitemap and robots; runs tests and evals), then `npx wrangler deploy`. This creates the Worker `eastern-fathers-search` with the `DB` binding and the static assets, at https://eastern-fathers-search.gparampil.workers.dev/. Check that `/` loads and `/admin/` is refused (503 if the Access variables are empty, 403 without a token once they are set).
5. Git auto-deploy: dashboard, Workers & Pages, the Worker `eastern-fathers-search`, Settings, Builds, Connect. Choose GitHub, account `gparampil`, repository `eastern-fathers-search`, branch `main`. Build command `python run_all.py verify`, deploy command `npx wrangler deploy`. (The build image has Python 3.14 and Node 24; the build needs Python 3.10 or newer.) Each push to `main` then builds and deploys.
6. Zero Trust dashboard (one.dash.cloudflare.com), Access, Applications, Add an application, Self-hosted. Application name `efs admin`. Add the hostname `eastern-fathers-search.gparampil.workers.dev`: the whole site while testing, then path `admin*` only after launch (also add a second destination with path `admin/*` if the form asks for it). Add a policy: Action Allow, Include, Emails, your own address. Save. Preview URLs, if you enable them, are separate hostnames and need their own application, or leave them off.
7. Open the new application, Overview, and copy the Application Audience (AUD) Tag. Your team domain is shown under Zero Trust, Settings, Custom Pages, or is the `<team>.cloudflareaccess.com` hostname on the login page.
8. (Done for this deployment.) Put both in `wrangler.toml` under `[vars]`: `ACCESS_TEAM_DOMAIN = "<team>.cloudflareaccess.com"` and `ACCESS_AUD = "<the AUD tag>"`. Commit and push; Workers Builds redeploys (or run `npx wrangler deploy`). Visit https://eastern-fathers-search.gparampil.workers.dev/admin/, sign in, and the dashboard loads. (Neither value is a secret; the AUD tag appears in every token.)
9. Optional, recommended: dashboard, your domain's Security, WAF, Rate limiting rules (a `workers.dev` site has no zone of its own; on a custom domain use this): Create rule. If incoming requests match: URI Path equals `/api/event` or `/api/request`, Method equals POST. Counting characteristic: IP. Requests: 20 per 1 minute (use 5 per 10 minutes for a separate rule on `/api/request`). Action: Block, duration 10 minutes. Without a custom domain the in-isolate guard is the only limit.
10. Optional page views: dashboard, Analytics & Logs, Web Analytics, Add a site, enter the hostname, choose the JS snippet option, and copy the `token` value. Put it in `site/config.js` as `cfBeaconToken`, commit and push. Leave it empty to load nothing.

Database size is small: at a few thousand searches a day D1's free tier is ample. To see the raw rows: `npx wrangler d1 execute efs --remote --command "select * from requests order by id desc limit 20"`.

## Roadmap

| Version | Scope |
|---|---|
| v1 (this) | Keyword and topic search over three public-domain volumes. Rule-based tags. |
| v1.1 | Tag the full public-domain corpus with a model, offline, after a cost estimate from `fsearch.tag estimate`. Tags validated against the vocabulary and sampled by a domain reader before they ship. |
| v2 | Semantic search and cited answers, behind a small server with a spend cap. A verbatim-quote verifier checks that every quoted sentence appears in the cited passage, and drops the answer if not. |
| Later | Church documents, only with written permission from the copyright holder. |

## Known limits of v1

- Translations are 19th-century English. Wording such as "thou" and "Ghost" is searched as written.
- Stemming is crude (about ten rules). "Almsgiving" does not match "alms-giving".
- The source text is a PDF and web conversion. Hyphenated line breaks are repaired by rule, and a few compounds may be joined wrongly.
- Section numbers follow the printed volume. Where the source dropped a number (Statues, Homily 15 has no section 5), the passage keeps the printed numbers it has.
- In the Ephrem volume the headings of Nativity Hymns XV to XIX are missing from the source file. The splitter starts a new hymn wherever stanza 1 follows a later stanza, so they are cited as Hymns 15 to 19; a reader should confirm the boundaries.
- Only five letter headings were found for the letters to Olympias, though the volume introduction speaks of seventeen; some may be unheaded and merged.
- Epiphany hymn titles and the hymn refrains are not indexed.

## Layout

```
fsearch/        rights, split, tag, index, search, redact, build_pages (Python standard library only)
topics.yaml     controlled vocabulary
data/           manifest.json (public), passages/ (committed pilot data), tags/
site/           index.html, privacy.html, search.js, analytics.js, config.js, style.css, _headers, admin/ (data, topic pages, sitemap.xml and robots.txt are generated)
src/worker.js   Worker entry: routes /api and /admin to the handlers, everything else to the static assets
functions/      request handlers (Pages-style onRequest modules, called by the Worker): api/ (public), admin/ (Access-protected), _lib/ (redact, validate, rate limit, Access JWT)
migrations/     D1 schema
tests/js/       node --test unit tests for the Functions
evals/          gold.yaml, run.py, baseline.json
docs/           architecture.md
tests/          unittest suite
```

## Rights

Code is MIT licensed. The bundled texts are public-domain translations; see [NOTICE](NOTICE).

Jurisdiction: the translations are 19th and early 20th century, and the translators died long ago. They are in the public domain under US rules and under India's life-plus-60 rule. The rights gate's 1930 cutoff on edition year is a conservative build check, not the legal test.
