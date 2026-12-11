# Eastern Fathers Search

Live site: https://georgeparamp.github.io/eastern-fathers-search/ (source: https://github.com/georgeparamp/eastern-fathers-search)

A topical search over the Eastern Church Fathers, built for readers in the Mar Thoma tradition. Type a topic or a word and get citable passages from the primary texts, grouped by author, with the match highlighted. Version 1 is a static site over three public-domain volumes. It runs in a browser with no server and no AI at query time.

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

Python 3.10 or newer and no installs. Node is optional and only used by one test.

```
python run_all.py verify          # rebuild index from committed data, run tests and evals
python -m http.server -d site     # then open http://localhost:8000 (the address bar holds the search)
```

To rebuild from the source corpus (not in this repository):

```
python run_all.py build --source /path/to/folder/of/txt-and-meta-yaml
python -m fsearch.tag estimate --source /path/to/folder    # token count for the full corpus
python -m fsearch.tag llm                                   # writes request files only; calls no API
```

How it works is in [docs/architecture.md](docs/architecture.md).

## Live site

https://georgeparamp.github.io/eastern-fathers-search/

`.github/workflows/pages.yml` runs `python run_all.py verify` on every push to `main`, then publishes `site/` to GitHub Pages. One-time setting: repository Settings, Pages, Source = "GitHub Actions". All paths in `site/` are relative, so the same files work under the `/eastern-fathers-search/` subpath and on localhost. A search lives in the address (`?q=fasting&topic=fasting&author=...`), so a link shares the search, and a link with those parameters runs it on load.

## Analytics and requests

Analytics are off. `site/config.js` ships with `goatcounter: ""`; while it is empty no script is loaded and nothing is sent. To turn it on, create a free [GoatCounter](https://www.goatcounter.com/) site and set the code (the part before `.goatcounter.com`) in `site/config.js`, then push.

When on, it counts page views (topic pages included), searches (normalised query and result count, sent on Enter or after 1.5 seconds idle on three or more characters, never per keystroke), passages opened in full, and topic and author filter use. A query or request containing an @, six or more digits in a row, or a URL is dropped and counted as `[redacted]` (`fsearch/redact.py` and `site/analytics.js` implement the same rule, and a test runs both). No cookies, no IP addresses stored by this site; see `site/privacy.html`. GoatCounter ignores localhost by default, so test against the live site. Visitors with tracker blockers are not counted.

The home page has a one-field box ("Missing a topic or a source?") and a one-click Request button on a zero-result search. A request is a GoatCounter event named `request/<text>`; at most five per page load. If analytics is off or blocked, the page says so and offers a pre-filled GitHub issue (`.github/ISSUE_TEMPLATE/topic-request.yml`, label `topic-request`).

In the GoatCounter dashboard, look at events whose paths start with `request/` (explicit requests) and `search-zero/` (searches that found nothing). Together they are the ingest backlog: what readers wanted that the corpus or the topic list does not cover.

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
site/           index.html, privacy.html, search.js, analytics.js, config.js, style.css (data, topic pages, sitemap.xml and robots.txt are generated)
evals/          gold.yaml, run.py, baseline.json
docs/           architecture.md
tests/          unittest suite
```

## Rights

Code is MIT licensed. The bundled texts are public-domain translations; see [NOTICE](NOTICE).

Jurisdiction: the translations are 19th and early 20th century, and the translators died long ago. They are in the public domain under US rules and under India's life-plus-60 rule. The rights gate's 1930 cutoff on edition year is a conservative build check, not the legal test.
