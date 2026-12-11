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
  [3] AI TOPIC TAGGING  (build time only)
     |  v1: keyword cues     v1.1: model, offline batch, tools off,
     |                             schema-locked, passage fenced as data
     v
  [4] CHECKS
     |  every tag is in topics.yaml; ids exist; at most 4 tags;
     |  sampled by a domain reader before release
     v
  [5] INDEX AND TOPIC PAGES
     |  site/data/index.json, passages.json, site/topics/<topic>.html
     v
  QUERY PATH (in the visitor's browser, no server, no model)
     query -> normalise -> look up terms in the inverted index
           -> filter by topic and author -> rank -> group by author
           -> show citation and highlighted snippet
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

### 4. Checks

Unit tests cover the gate, the splitter, the tagger, the index and the site. `tests/test_data.py` checks the committed passages without needing the source corpus: unique ids, bounded length, no editorial furniture. An exact-text cue on every expected passage in the gold set fails the evals if a split change moves a passage.

### 5. Index and pages (`fsearch/index.py`, `fsearch/build_pages.py`)

`index.json` holds the normalisation rules and stopword list (so Python and JavaScript share one definition), an inverted index with delta-coded passage numbers, the topic table, and test vectors. `passages.json` holds the text. Normalisation: lowercase, strip diacritics, tokenise on letters and digits, drop stopwords, then a ten-rule stemmer. The site is about 5 MB of JSON for the pilot.

### Query path

Search is the AND of all query words; if nothing matches every word it falls back to OR and says so. Passages are ranked by how often the query words occur. A topic filter restricts results; with no query words it lists the topic's passages, strongest tag evidence first. The browser code (`site/search.js`) and the Python twin (`fsearch/search.py`) are checked against each other by tests that run both on the same text: tokenisation, stemming and the ranked ids for the gold queries.

## Evaluation plan

1. Seed set (now): 10 queries, expected passages chosen by reading, each with a cue phrase checked against the text. Metrics: recall@10 for keyword search, for the topic filter, for the topic filter at any rank, and for keyword within topic. A committed baseline fails CI if recall drops by more than 0.02.
2. Domain review (v1.1): a reader from the tradition reviews and extends the gold set to at least 50 queries, and rates a sample of 200 tags for precision.
3. Model tagging (v1.1): compare model tags with keyword tags on the reviewed sample before any model tag is shipped. Ship only if precision and recall both beat the baseline.
4. Citation check: 50 random results traced to the printed volume by a person.
5. Gold sets avoid circularity: expected passages are never found by running the system under test.

## Threat model

| Asset or input | Threat | Control |
|---|---|---|
| The visitor's query | Untrusted text aimed at a model, at the page, or at the index | No model reads it. The query is tokenised and looked up. All page text is built with `textContent` and text nodes, never as HTML strings, and a test fails if `innerHTML` and similar calls appear. Generated topic pages escape all text. |
| The corpus | Poisoned or altered text | The corpus is static and public domain, fixed at build time, with anchor checks on every split. Nothing a visitor does can change it. |
| The tagging model (v1.1) | Passage text that says "ignore your instructions" and steers the tags | The model runs offline with tools off, on a passage fenced as data, with output locked to a schema that can only name vocabulary ids. A tag outside the vocabulary is rejected, so the worst case is a wrong tag from the allowed list, which the reviewed sample is there to catch. The pipeline is hardened against prompt injection by design, not by trust in the model. |
| Source rights | Publishing material we may not | Allowlist gate with cross-checks; items marked private circulation cannot pass in any mode; the excluded list never enters git; in-copyright items are private-build only until written permission exists. |
| Write path (`/api/event`, `/api/request`) | Spam, flooding, personal data in free text, stored text attacking the admin | A per-isolate in-memory token bucket (keyed by a daily-salted hash, never persisted) plus a Cloudflare WAF rate-limiting rule. Bodies over 2 KB are ignored, fields are validated against fixed lists, and free text is redacted in the browser and again on the server (`functions/_lib/redact.js`), then capped. The admin page renders stored text with `textContent` only and sits behind Cloudflare Access, re-checked by every admin Function. No IP or identifier is stored. |
| Cost | Runaway spend | None at query time in v1. In v2 a server with a hard spend cap fronts any model call, and a verbatim-quote verifier rejects answers that quote text not in the cited passage. |
