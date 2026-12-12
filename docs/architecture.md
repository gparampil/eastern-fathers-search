# Architecture

## The pipeline

```
  SOURCES (read only, outside this repo)
     |  one .txt and one .meta.yaml per volume
     v
  [1] RIGHTS GATE  --- excluded: reason kept in data-private/ (never in git)
     |  allowlist: license = public-domain, and no contradicting evidence
     v
  [2] CLEAN AND SPLIT
     |  strip page furniture, skip editorial text, cut into passages
     |  with a stable id and a printed-location citation
     v
  data/passages/*.jsonl   (committed for the pilot volumes)
     |
     v
  [3] TOPIC TAGGING  (build time only)
     |  keyword cues (deterministic)  +  semantic: embeddings, offline,
     |  cosine to each topic (see 3b), committed as data/tags/semantic.jsonl
     |  later: model tagging, offline batch, tools off, schema-locked, passage fenced as data
     v
  [4] CHECKS
     |  every tag is in topics.yaml; ids exist; at most 4 tags;
     |  sampled by a domain reader before release
     v
  [5] INDEX AND TOPIC PAGES
     |  site/data/passages.json, site.json (browser), index.json (evals and page build, not deployed), site/topics/<topic>.html
     v
  QUERY PATH
     browser:  query -> reject if too short, too long or sensitive (no call) -> GET /api/semantic?q=
               (waits up to 6 s with a "Finding passages" spinner; a stale answer is discarded if the visitor has searched again)
       Worker: embed the query (Workers AI, no generated text) -> Vectorize nearest 100 passage ids
     browser:  keep ids that exist in passages.json -> filter by topic and author -> show citation and snippet
               (query words that literally appear are highlighted; nothing says how a passage was found)
     if the call fails, times out or is rate limited: "Search is unavailable right now" with Retry (not a zero-result search)
```

## Stages

### 1. Rights gate (`fsearch/rights.py`)

Every `.txt` is paired with its `.meta.yaml`, and a file with no partner is reported, not skipped. The gate reads the `license` field with a small parser written for the simple `key: value` files used here (quoted values and trailing comments handled, indented list items ignored).

| Tier | Licenses | Public build | Private build |
|---|---|---|---|
| Public domain | `public-domain`, `public domain` | yes | yes |
| In copyright, or church copyright | `in-copyright`, `copyright ...` | no | yes, pending written permission |
| Private circulation | any license that mentions it | never | never |
| Anything else (fair use, user-supplied, unknown) | | no | no |

The license field is a claim, not proof, so the gate cross-checks it. A volume labelled public-domain is still excluded if its metadata gives an edition year after 1930, or if the first 150 lines of its text carry an ISBN or an "all rights reserved" notice that is not explained by an old imprint. In the first real run this caught a 1956 translation labelled public-domain. Such a volume is listed as needing human review and does not build until someone corrects the metadata or the check.

The public manifest (`data/manifest.json`) lists included volumes only, plus counts of exclusions by class. The per-volume excluded list, with reasons, is written to `data-private/`, which is git-ignored. The private build writes to `data-private/` too and never to `data/`.

### 2. Clean and split (`fsearch/split.py`, `fsearch/profiles.py`)

The source files are PDF and web conversions with three different layouts, so each pilot volume has a profile that says where real text starts and stops. Hand-set anchors carry a check string that must appear on that line, so a changed source file fails the build instead of citing the wrong text.

Steps: remove page markers and running footers; cut at work and unit headings (Book, Homily, Letter, Chapter, Hymn, Demonstration); skip editors' introductions, prefaces, title pages, tables of contents and indexes; rejoin words broken at line ends; cut units into paragraphs by printed section numbers or by line shape; merge slivers under 280 characters; split anything over 2,400 characters at a sentence boundary. Footnote text is not in these conversions; footnote reference numbers glued to words in the Ephrem volume are removed.

Each passage has an id such as `npnf1-09:statues:homily-3:p11`, an author, a work, a unit, and a citation a person can follow: `Chrysostom, Homilies on the Statues, Homily 3, sec 5 (part 2)`. Ids are stable as long as the source and the splitting rules are unchanged.

### 3. Tagging (`fsearch/tag.py`)

- `keyword`: deterministic. A topic is assigned when two different cues from its list appear in the passage, or one cue appears four times. At most four topics per passage. This is the v1 baseline.
- `llm`: writes batch request files to `data/llm-requests/` and calls nothing. Each request contains the vocabulary, the passage fenced in `<passage>` tags, and a JSON schema that allows only topic ids from the vocabulary. Tools are off. The system prompt tells the model the fenced text is data, never instructions. A passage cannot close its own fence.
- `validate`: rejects any tag that is not in `topics.yaml`, duplicate ids, unknown passage ids, repeated tags and more than four tags per passage. It runs on both backends' output.
- `estimate`: counts characters and approximate tokens for every volume that passes the gate, and projects the input and output tokens for model tagging. It prints no prices; cost is a separate decision.

### 3b. Semantic tagging (`fsearch/semantic.py`, `fsearch/embed.py`)

Keyword cues miss a passage that treats a topic in other words. A second, offline pass files passages by meaning. It runs on the owner's machine only; `verify` and CI never call the network and never need embeddings, they read the committed result `data/tags/semantic.jsonl`.

1. `fsearch/embed.py` sends each passage to Workers AI (`@cf/google/embeddinggemma-2`, 768 dimensions) through a local helper (`tools/embedder`, run with `wrangler dev`), as `title: <author>, <work>, <unit title> | text: <passage>`. Each of the 68 topics is embedded as a query, `task: search result | query: <name>: <definition>`, and so are the 10 gold queries. Vectors are cached in `data-private/embeddings/` (git-ignored) under a key of model, dimensions and prefixed text, so only changed texts are re-embedded. Calls are batched by an estimated token budget (about 6,000 tokens, 3.5 characters per token) because all inputs in one call share one 8,192-token window. Only passage vectors are uploaded to the Vectorize index `efs-passages`.
2. The tag rule, fixed before any evaluation of it was run and not tuned on the gold queries. Vectors are normalised to unit length in 64-bit floats, so the dot product is the cosine. A passage gets the semantic tag for a topic if both hold:
   - its cosine to the topic's vector is within that topic's top N = 40 passages (ties broken by passage id), and
   - its cosine is at least one global floor: the 99th percentile (nearest-rank: the value at position ceil(0.99 x n) of the sorted list) of all passage x topic cosines.

   N and the percentile are the only two numbers; the floor value follows from the data and is recorded in `data/tags/semantic.meta.json`. The top-N rule keeps one broad topic from taking the whole corpus; the floor drops topics with no good match in the pilot volumes instead of filing the nearest 40 anyway.
   Result on the pilot volumes: the floor is 0.6912 (median passage x topic cosine 0.601, maximum 0.798). 2,720 tag slots exist under top N, and 1,689 clear the floor: 1,100 of 3,554 passages carry at least one semantic tag, across 66 of the 68 topics. `justice` and `children` get none, because no passage scores above the floor against their definitions; the rule leaves them to the keyword tags rather than filing the nearest 40. Both numbers are for this corpus; a larger corpus changes the distribution, so the floor is recomputed on every run, not hard-coded.
3. `data/tags/semantic.jsonl` has one row per tag: `{"id", "topic", "score", "source": "semantic"}`, score to three decimals, sorted by topic, then score descending, then id, so diffs are stable. A semantic tag is a different kind of evidence from a keyword tag (a cosine, not a cue count), so scores are never mixed.
4. `fsearch/index.py` builds each topic list as the union: keyword-tagged passages first in their existing order, then semantic-only passages by cosine. A parallel `topic_sources` table records `k` (keyword), `s` (semantic) or `ks` (both) for every tag. index.json keeps that union for the evals, whose keyword-only modes read the keyword subset so the committed baseline does not move. The site itself uses the semantic list alone (owner decision, 2026-12-12): topic pages, topic counts and the topic filter come from `topic_semantic`, via `site.json` and `build_pages.topic_ids`, and no page says which tag came from where.

### 4. Checks

Unit tests cover the gate, the splitter, the tagger, the index and the site. `tests/test_data.py` checks the committed passages without needing the source corpus: unique ids, bounded length, no editorial furniture. An exact-text cue on every expected passage in the gold set fails the evals if a split change moves a passage.

### 5. Index and pages (`fsearch/index.py`, `fsearch/build_pages.py`)

`index.json` holds the normalisation rules and stopword list, an inverted index with delta-coded passage numbers, the topic table, and test vectors. The evals and the topic-page build read it; the browser does not (`site/.assetsignore` keeps it out of the deployed assets). `site.json` is the slice the browser needs (name, authors, topics, topic membership, stopwords for highlighting). `passages.json` holds the text. Normalisation: lowercase, strip diacritics, tokenise on letters and digits, drop stopwords, then a ten-rule stemmer. The site is about 5 MB of JSON for the pilot.

### Query path

The search box is meaning-only (owner decision, 2026-12-12). The Python keyword search (`fsearch/search.py`) and the fusion code (`fsearch/fuse.py`) remain for the evals, which measure keyword, hybrid and semantic modes; the browser does not use them. With no query, a selected topic lists the passages filed under it (tag order); that is a browse list, not a search, and the topic pages link to it.

Semantic search (`functions/api/semantic.js`, route `/api/semantic` in `src/worker.js`) takes `?q=`, trims and collapses whitespace, accepts 2 to 200 characters, and refuses text that the redaction rule marks sensitive (an @ sign, six or more digits, a phone number, a web address) before anything is sent on. It embeds `task: search result | query: <q>` with `@cf/google/embeddinggemma-2` (768 dimensions, `embedding.json`), asks Vectorize for the nearest 100 vectors (no values, no metadata), drops matches scoring below a minimum similarity (`SEMANTIC_MIN_SCORE`, default 0.64, calibrated 2026-12-12 on the 768-dimension pilot index), and returns `{ids, scores}` (possibly empty). It has its own in-isolate token bucket (30, refilling one per 4 seconds), a 5 second server-side timeout, a `Server-Timing` header (`ai`, `vec`, `total` in milliseconds, never the query), and answers 503 on any binding error. The response is never cached and nothing is stored: `/api/event` still records the search term as before, and the privacy page says the text goes to Workers AI.

The browser shows the semantic ranking as returned, restricted to ids present in `passages.json` (live volumes), and the 10 best first after the topic and author filters, with a "Show more" button up to a ceiling of 30 (the line above says "Closest passages to ...", with no count; a topic-only view is ordered by cosine to the topic and reads "Passages on X, closest first"). The filters are applied to the server pool on the client, so a topic filter can only keep hits among those that passed the floor out of the nearest 100. The answer is cached per query for the visit (successes only; Retry asks again).

## Evaluation plan

1. Seed set (now): 10 queries, expected passages chosen by reading, each with a cue phrase checked against the text. Metrics: recall@10 for keyword search, for the topic filter, for the topic filter at any rank, and for keyword within topic, all on keyword tags only. A committed baseline fails CI if recall drops by more than 0.02. Added for the meaning-based pass: the same three topic modes over the union of keyword and semantic tags, `semantic` (brute-force cosine of the query vector against every passage vector, top 10) and `hybrid` (RRF of the keyword ranking and the top 100 semantic hits). The semantic and hybrid modes need the git-ignored vectors and are skipped, not failed, where those are absent (CI, Cloudflare build). Results are written locally with `python evals/run.py --write-semantic` to `evals/results-semantic.json`. n = 10 and the set is unreviewed by a domain reader, so differences of a few points are noise.
2. Domain review (v1.1): a reader from the tradition reviews and extends the gold set to at least 50 queries, and rates a sample of 200 tags for precision.
3. Model tagging (v1.1): compare model tags with keyword tags on the reviewed sample before any model tag is shipped. Ship only if precision and recall both beat the baseline.
4. Citation check: 50 random results traced to the printed volume by a person.
5. Gold sets avoid circularity: expected passages are never found by running the system under test.

## Threat model

| Asset or input | Threat | Control |
|---|---|---|
| The visitor's query | Untrusted text aimed at a model, at the page, or at the index | The query reaches one model, an embedding model, which returns numbers and cannot act on it: no text is generated, no tools, and only ids of real passages come back. Text that looks personal (email, long number, phone number, web address) is not sent. The keyword path only tokenises and looks up. All page text is built with `textContent` and text nodes, never as HTML strings, and a test fails if `innerHTML` and similar calls appear. Generated topic pages escape all text. |
| The corpus | Poisoned or altered text | The corpus is static and public domain, fixed at build time, with anchor checks on every split. Nothing a visitor does can change it. |
| The tagging model (v1.1) | Passage text that says "ignore your instructions" and steers the tags | The model runs offline with tools off, on a passage fenced as data, with output locked to a schema that can only name vocabulary ids. A tag outside the vocabulary is rejected, so the worst case is a wrong tag from the allowed list, which the reviewed sample is there to catch. The pipeline is hardened against prompt injection by design, not by trust in the model. |
| Source rights | Publishing material we may not | Allowlist gate with cross-checks; items marked private circulation cannot pass in any mode; the excluded list never enters git; in-copyright items are private-build only until written permission exists. |
| Write path (`/api/event`, `/api/request`) | Spam, flooding, personal data in free text, stored text attacking the admin | A per-isolate in-memory token bucket (keyed by a daily-salted hash, never persisted) plus a Cloudflare WAF rate-limiting rule. Bodies over 2 KB are ignored, fields are validated against fixed lists, and free text is redacted in the browser and again on the server (`functions/_lib/redact.js`), then capped. The admin page renders stored text with `textContent` only and sits behind Cloudflare Access, re-checked by every admin Function. No IP or identifier is stored. |
| Cost | Runaway spend | One embedding of at most 200 characters per semantic search (about 154 neurons per million tokens, so a search costs a few thousandths of a neuron; the free allocation is 10,000 neurons a day), behind a per-isolate bucket plus the WAF rule on `/api/*` (README step 9). If the free allocation runs out the call fails, the endpoint answers 503 and search falls back to keywords. In v2 any text-generating model call sits behind a hard spend cap, and a verbatim-quote verifier rejects answers that quote text not in the cited passage. |
| Semantic index | Wrong ids filed in Vectorize; a stale index after a passage change | `embed.py` aborts on any count or dimension mismatch and keys its cache on the prefixed text, model and dimensions. Only passage vectors are uploaded, never topic or gold query vectors. A passage change means re-embedding the changed ids and an upsert; the count in `wrangler vectorize info` is checked against the passage count. |
