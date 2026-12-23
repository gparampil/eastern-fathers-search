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
  data/passages/*.jsonl   (committed, all 28 volumes; the chunk is the unit from here on, see 5)
     |
     v
  [3] TOPIC TAGGING  (build time only)
     |  keyword cues (deterministic)  +  semantic: embeddings, offline,
     |  cosine to each topic (see 3b), committed as data/tags/semantic-chunks.jsonl
     |  later: model tagging, offline batch, tools off, schema-locked, passage fenced as data
     v
  [4] CHECKS
     |  every tag is in topics.yaml; ids exist; at most 4 tags;
     |  sampled by a domain reader before release
     v
  [5] INDEX AND TOPIC PAGES
     |  site/data/site.json + site/data/p/<k>.json shards (browser), functions/_lib/corpus.json (Worker),
     |  site/topics/<topic>.html; build/eval/index.json + passages.json for the three pilot volumes (evals only, not deployed)
     v
  QUERY PATH
     browser:  query -> reject if too short, too long or sensitive (no call) -> GET /api/semantic?q=
               (waits up to 6 s with a "Finding passages" spinner; a stale answer is discarded if the visitor has searched again)
       Worker: embed the query (Workers AI, no generated text) -> Vectorize nearest 100 chunk ids (c<n>), or the best 30
               by one author (metadata filter), or the chunks of one topic ranked by cosine (getByIds, no floor)
     browser:  fetch only the shards the cards being drawn need -> show citation and snippet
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

The source files are PDF and web conversions with three different layouts, so each volume has a profile that says where real text starts and stops. Hand-set anchors carry a check string that must appear on that line, so a changed source file fails the build instead of citing the wrong text.

Steps: remove page markers and running footers; cut at work and unit headings (Book, Homily, Letter, Chapter, Hymn, Demonstration); skip editors' introductions, prefaces, title pages, tables of contents and indexes; rejoin words broken at line ends; cut units into paragraphs by printed section numbers or by line shape; merge slivers under 280 characters; split anything over 2,400 characters at a sentence boundary. Footnote text is not in these conversions; footnote reference numbers glued to words in the Ephrem volume are removed.

Each passage has an id such as `npnf1-09:statues:homily-3:p11`, an author, a work, a unit, and a citation a person can follow: `Chrysostom, Homilies on the Statues, Homily 3, sec 5 (part 2)`. Ids are stable as long as the source and the splitting rules are unchanged.

### 3. Tagging (`fsearch/tag.py`)

- `keyword`: deterministic. A topic is assigned when two different cues from its list appear in the passage, or one cue appears four times. At most four topics per passage. This is the v1 baseline.
- `llm`: writes batch request files to `data/llm-requests/` and calls nothing. Each request contains the vocabulary, the passage fenced in `<passage>` tags, and a JSON schema that allows only topic ids from the vocabulary. Tools are off. The system prompt tells the model the fenced text is data, never instructions. A passage cannot close its own fence.
- `validate`: rejects any tag that is not in `topics.yaml`, duplicate ids, unknown passage ids, repeated tags and more than four tags per passage. It runs on both backends' output.
- `estimate`: counts characters and approximate tokens for every volume that passes the gate, and projects the input and output tokens for model tagging. It prints no prices; cost is a separate decision.

### 3b. Semantic tagging (`fsearch/semantic.py`, `fsearch/embed.py`)

Keyword cues miss a passage that treats a topic in other words. A second, offline pass files passages by meaning. It runs on the owner's machine only; `verify` and CI never call the network and never need embeddings, they read the committed result `data/tags/semantic-chunks.jsonl` (the earlier per-passage tags, `data/tags/semantic.jsonl`, are the pilot's and feed only the evals).

1. `fsearch/embed.py` sends each chunk to Workers AI (`@cf/google/embeddinggemma-2`, 128 dimensions, `embedding.json`) through a local helper (`tools/embedder`, run with `wrangler dev`), as `title: <author>, <work>, <unit title> | text: <chunk text>` (the title comes from the chunk's first passage). Each of the 68 topics is embedded as a query, `task: search result | query: <name>: <definition>`, and so are the 10 gold queries. Vectors are cached in `data-private/embeddings/` (git-ignored) under a key of model, dimensions and prefixed text, so only changed texts are re-embedded. Calls are batched by an estimated token budget (about 6,000 tokens, 3.5 characters per token) because all inputs in one call share one 8,192-token window. `python -m fsearch.embed export-chunks` writes the vectors for Vectorize as `{id: c<n>, values, metadata: {author}}` and fails on any missing, extra or stale chunk. The pilot used 768 dimensions per passage in the index `efs-passages` (`LEGACY_768` in `fsearch/embedding.py`); the 768-dimension cache is kept for the rollback.
2. The pilot's tag rule (768 dimensions, per passage; kept for the evals), fixed before any evaluation of it was run and not tuned on the gold queries: vectors are normalised to unit length in 64-bit floats, so the dot product is the cosine, and a passage gets the semantic tag for a topic if it is within that topic's top N = 40 passages (ties by passage id) and its cosine is at least one global floor, the 99th percentile (nearest-rank) of all passage x topic cosines. On the three pilot volumes the floor was 0.6912 and 1,689 of 2,720 slots cleared it. Applied to the full corpus the floor left `scripture` with one tag, which is why the site's rule below has none.
   The site's rule (`python -m fsearch.semantic chunk-tags`): per topic, the 40 chunks with the highest cosine at 128 dimensions, ties by chunk number, **no floor**. Cosines are not comparable across topics (a definition of `scripture` scores low against almost everything, one of `sin` high), so a global floor starves some topics, and 40 of 26,181 chunks is already strict. `data/tags/semantic-chunks.jsonl` has one row per tag, `{"topic", "n", "id", "score"}` (n is the chunk number, id the first passage's id, score to four decimals), 68 x 40 = 2,720 rows, and `semantic-chunks.meta.json` records the rule. `fsearch.semantic.validate_chunk_tags` (run by the index build, by `verify` and by a test) works from committed files alone and fails if a row's id does not match chunk n, which is how a renumbering would show up.
3. The pilot file `data/tags/semantic.jsonl` has one row per tag: `{"id", "topic", "score", "source": "semantic"}`, score to three decimals, sorted by topic, then score descending, then id, so diffs are stable. A semantic tag is a different kind of evidence from a keyword tag (a cosine, not a cue count), so scores are never mixed.
4. `fsearch/index.py` builds each topic's list from the chunk tags: chunk numbers, best first, in `site.json` (`topic_passages`) and in `functions/_lib/corpus.json`. The site uses the chunk tags alone (owner decision, 2026-12-12) and no page says how a passage was filed. The pilot build (`python -m fsearch.index --eval`) still builds the union of keyword and semantic lists into `build/eval/index.json` for the evals, whose keyword-only modes read the keyword subset so the committed baseline does not move.

### 4. Checks

Unit tests cover the gate, the splitter, the tagger, the index and the site. `tests/test_data.py` checks the committed passages without needing the source corpus: unique ids, bounded length, no editorial furniture. An exact-text cue on every expected passage in the gold set fails the evals if a split change moves a passage.

### 5. Chunks, shards and pages (`fsearch/chunk.py`, `fsearch/index.py`, `fsearch/build_pages.py`)

**The chunk is the unit of everything on the site**: a run of consecutive passages of one author, work and unit, up to 2,000 characters (`build_chunks`). `fsearch.chunk.corpus_chunks()` reads every file in `data/passages` sorted by file name, with no manifest filter, and numbers the chunks from 0: 36,227 passages make 26,181 chunks. The number is the position in that list, the Vectorize id is `c<n>`, and the vector exporter, the shards, the topic tags and the Worker module all come through that one function. One result is one card is one chunk, so one chunk of 18 verses cannot fill the top 10 with one score. Changing any passage or its order renumbers the corpus: regenerate the vectors and the files together, never one without the other. For that reason every volume with a file must be live (the index build refuses otherwise).

`python -m fsearch.index` writes:

- `site/data/p/<k>.json`: shard k holds chunks 16k to 16k+15 (1,637 files, 40 KB at most): `{v, k, chunks: [{id, author, work, citation, text: [passage texts]}]}`. `id` is the first passage's id (what analytics records), `author` an index into `site.json`'s author list. A chunk of several passages gets a citation for the whole range: first and last citation joined at the trailing locator when they differ only there ("..., Treatise 45, para 18 to para 22"), otherwise "first to last". The stale `passages.json` and `index.json` of earlier builds are deleted, and `site/p` is emptied before writing.
- `site/data/site.json`, the only other file the browser loads: name, authors, topics, `topic_passages` (chunk numbers), stopwords (to pick words to highlight), `count` (passages), `chunks`, `volumes`, `shard` (16), `author_runs` (`[[first chunk, author index], ...]`, so the browser and the Worker can tell the author of any chunk by a binary search) and `v`, a 12-character hash of every chunk id and text. A page open during a deploy compares `v` with the server's and the shards' and shows "The site has been updated. Please reload." instead of wrong passages.
- `functions/_lib/corpus.json`: authors, `author_runs`, `topic_passages` and `v`, about 18 KB, for the Worker (free-plan CPU is 10 ms, so it never parses shards). It is generated, **committed**, and a test fails if the committed copy differs from a fresh build; regenerate with `python -m fsearch.index` and commit it with any change to passages, tags or topics.

Limits checked on the free plan (Workers static assets: 20,000 files, 25 MiB each): `site/` deploys 1,727 files (1,637 shards, 69 topic pages and 21 others; the count `wrangler deploy --dry-run` reports) totalling 54.3 MB, the largest being 122 KB (a page), well under both limits.

The word index (`index.json`, inverted index with delta-coded passage numbers, normalisation rules, test vectors) and the columnar `passages.json` exist only for the evals, for the three pilot volumes, in the git-ignored `build/eval` (`python -m fsearch.index --eval`; `evals/run.py` builds it when missing). Normalisation: lowercase, strip diacritics, tokenise on letters and digits, drop stopwords, then a ten-rule stemmer.

Topic pages (`build_pages.py`) read `site.json` and only the shards their topics need. One card per chunk: the excerpt is the first passage, "Read full passage" shows every passage of the chunk as its own paragraph. Authors are ordered by number of passages, or, when a topic has more than six authors, by the best-scoring chunk, so a topic with 14 authors leads with the strongest ones. Sections stack vertically and the author jump list wraps, so nothing scrolls sideways at 375 px.

### Query path

The search box is meaning-only (owner decision, 2026-12-12). The Python keyword search (`fsearch/search.py`) and the fusion code (`fsearch/fuse.py`) remain for the evals, which measure keyword, hybrid and semantic modes; the browser does not use them. With no query, a selected topic lists the passages filed under it (tag order); that is a browse list, not a search, and the topic pages link to it.

Semantic search (`functions/api/semantic.js`, route `/api/semantic` in `src/worker.js`) takes `?q=`, trims and collapses whitespace, accepts 2 to 200 characters, and refuses text that the redaction rule marks sensitive (an @ sign, six or more digits, a phone number, a web address) before anything is sent on. It embeds `task: search result | query: <q>` with `@cf/google/embeddinggemma-2` (128 dimensions, `embedding.json`), asks Vectorize for the nearest 100 chunk ids (no values, no metadata), then rescores those 100 exactly: their vectors come from `getByIds` (20 a call) and the cosine is computed in the Worker, because the approximate score at 128 dimensions is far off (a vector against itself scores 0.72), so the approximate top 50 with values finds 84% of the true top 10 on 14 real queries while top 100 with an exact rescore finds 94%. The floor applies to the exact score, drops matches scoring below a minimum similarity (`SEMANTIC_MIN_SCORE`, default 0.80, calibrated 2026-12-15 offline on all 26,381 chunks at 128 dimensions: the 10 gold queries score at least 0.835 at rank 10, the lowest real query tested 0.811; off-topic tops are car engine 0.768, cake recipe 0.752, smartphone battery 0.778, football 0.761, while "stock market investing tips" reaches 0.816 and returns a few passages on the love of money, which is accepted), and returns `{ids, scores, v}` (ids are `c<n>`, possibly empty; `v` is the corpus version).

Two optional parameters move the filters to the server. `author=<name>` is checked against the known author list (400 if unknown) and sent to Vectorize as the metadata filter `{author: name}`, so the best 30 by that author are found rather than whatever is left of the overall top 100 (this needs the metadata index on `author`, created before the vectors are inserted). `topic=<id>` is checked against the known topic ids (400 if unknown) and ranks that topic's 40 chunks for the query: their vectors come from `VECTORIZE.getByIds` (20 ids a call, so two calls), the cosine is computed in the Worker, the result is sorted best first with no floor (the topic is the filter). With both, the topic's chunks are cut to that author first. A topic filter over the top 100 of 26,181 would almost always be empty, which is why it is not done that way. The Worker reads `functions/_lib/corpus.json` for the author list, `author_runs` and `topic_passages`. It has its own in-isolate token bucket (30, refilling one per 4 seconds), a 5 second server-side timeout, a `Server-Timing` header (`ai`, `vec`, `total` in milliseconds, never the query), and answers 503 on any binding error. The response is never cached and nothing is stored: `/api/event` still records the search term as before, and the privacy page says the text goes to Workers AI.

The browser shows the ranking as returned, the 10 best first with a "Show more" button up to a ceiling of 30 (the line above says "Closest passages to ...", with no count; a topic-only view is ordered by cosine to the topic and reads "Passages on X, closest first", and its author filter uses `author_runs`, with no server call). It fetches only the shards the cards being drawn need, in parallel and cached in memory; a failed shard shows the "Search is unavailable" box with Retry. Changing the author or topic with a query asks the server again. The answer is cached per query, author and topic for the visit (successes only; Retry asks again). Every await re-checks that the run is still the newest, so a stale answer, or a Show more from an old result set, never draws. A card shows the snippet from whichever passage of the chunk best matches the query words (else the first); opening it shows each passage as its own paragraph and records the first passage's id.

## Quarantine of garbled OCR (temporary)

`fsearch/quarantine.py` marks a chunk as quarantined when any passage in it, in one of the volumes that still hold scanned text (the constant `VOLUMES`; for Cyril on Luke vol. 1 only Sermons 66 onward), has three or more matches of a debris pattern (replacement characters, markup characters, "Digitized by Google"). Clean volumes are never touched. The sorted chunk numbers, the corpus version, a reason and the passage count go to `functions/_lib/quarantine.json`, which the Worker bundles (about 7 KB). Effects:

- `/api/semantic` drops those chunks from Vectorize candidates before the exact rescore, from topic rankings and from any editor pin, so results still fill to 10 and 30 from good chunks. The floor and rescore logic are unchanged.
- `fsearch.index` removes them from `topic_passages`, so `site.json`, the Worker module (`corpus.json`), the topic pages and the browser's topic counts exclude them. The chunk list, shards, vectors and the corpus version (`v`) are not changed.
- `/api/rules` never lists a quarantined chunk. `/admin/api/stats` reports the hidden passage count, shown on the dashboard. Nothing is written to the database.
- The Sources page notes it on each of those three volumes.

Lift it by replacing the volume files in `data/passages` with clean texts and rebuilding (the pattern then finds nothing and the list empties), or by emptying `VOLUMES` in `fsearch/quarantine.py` and rebuilding (the build rewrites `quarantine.json`; editing it by hand does not stick). `python -m fsearch.quarantine --check` fails when the committed list is stale; a unit test does the same.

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
| Semantic index | Wrong ids filed in Vectorize; a stale index after a passage change | `embed.py` aborts on any count or dimension mismatch and keys its cache on the prefixed text, model and dimensions. `export-chunks` checks every chunk against both the chunk id and that content key and fails on a missing, extra or stale one. Only chunk vectors are uploaded, never topic or gold query vectors. A passage change renumbers the chunks: re-embed, re-export and re-upload the vectors and regenerate the shards and `corpus.json` together; the count in `wrangler vectorize info` is checked against 26,181 and the stored dimensions against 3,351,168; when the corpus shrinks, the ids past the new last chunk are deleted. |
