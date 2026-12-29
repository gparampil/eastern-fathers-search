# Eastern Fathers Search

**An AI search product in which the AI finds the passage and never writes the answer.**

Live site: https://eastern-fathers-search.gparampil.workers.dev/

![Search results for "forgiving enemies", showing passages from John Chrysostom with their citations](images/search-results.jpg)

Type a question or a topic and the site returns the closest passages from the Eastern Church Fathers. Each result is the translator's own text, with its citation. The site covers 28 public-domain volumes: 36,226 passages by 43 authors, also filed under 68 topics. It runs on Cloudflare's free plan.

This page explains the decisions behind it. The full code is private. Two short samples are in [`samples`](samples).

## The problem

Study groups, clergy and seminary students want to know what the early Fathers said about a subject. The texts are free, but they fill long volumes. A web search mostly leads to commentary, and a word search misses a passage that makes the point in other words. A chatbot would answer fluently, and could invent a quotation that someone then repeats in a sermon.

## Three decisions

### 1. Nothing is generated when someone searches

A language model writing answers would have made the better demo. I chose retrieval only, because an invented quotation is the worst failure this product could have. The model turns the search into numbers, the server finds the passages with the closest numbers, and the reader sees the source.

The cost is real: there are no conversational answers, and the reader does more of the work.

AI does draft some text away from the search box: short biographies, topic summaries and a few plain-English paraphrases. Each was reviewed before it was published. The biographies carry a label, and the About page explains the rest. If an original passage changes, the build stops until its paraphrase has been reviewed again ([`samples/approved-paraphrase`](samples/approved-paraphrase)).

### 2. Upgrades had to beat the simple version

I set a baseline and had the usual improvements tested against it. The score is the share of expected passages found in the top 10.

| Version | Score | Decision |
|---|---|---|
| Keyword search | 0.25 | Replaced |
| **Search by meaning (baseline)** | **0.32** | **Kept** |
| Keyword and meaning combined | 0.30 | Rejected |
| Adding a re-ranking model | 0.19 to 0.20 | Rejected: worse |
| Two other embedding models | 0.20 and 0.27 | Rejected: worse |
| A small language model rewriting the search first | 0.33 to 0.35 | Rejected: gain too small to trust |

Rewriting had a second problem. It turned off-topic searches into church language, so they got past the filter that should have returned nothing.

The test had only 10 questions, chosen by someone who is not a scholar of the field, on the first three volumes. It shows direction, not precision.

### 3. The free plan was a design limit

The plan allows 5 million stored numbers. At the original vector size, three volumes used 2.7 million, so all 28 could not fit. Shorter vectors and longer passages brought the full set down to 3.4 million. The test score went from 0.32 to 0.30, and the library grew from 3 volumes to 28.

## How it works

![Diagram: texts are prepared offline, searches are answered online, and an editor approves changes suggested by reader feedback](images/how-it-works.svg)

## Three problems and how they were fixed

**Test against the live service, not only a copy.** When all 28 volumes were loaded, three days before the public launch, every search came back empty. The database compresses vectors to save space, and its scores were far off: a passage compared with itself scored 0.72 instead of 1.0. My cut-off was 0.80, so everything was thrown away. The offline tests had passed because they used exact scores.

The fix takes the database's 100 nearest passages and scores them again exactly. On 14 test searches it found 94% of the true top 10, against 84% for the simpler fix. The code is in [`samples/exact-rescore`](samples/exact-rescore).

**Free to use does not mean fit to read.** A problem report showed that seven volumes came from poor scans. Every search result containing garbled text was hidden the same day. Clean copies of the same translations replaced most of it within a day, and the rest was corrected against the page scans over the next four days. I had checked the rights to every text and had not checked its quality.

**Readers search in words the texts never use.** The Fathers wrote about gambling, slavery and abortion, but these translations often use older words. In a trial of 30 modern terms, adding a search for the older words raised the clearly relevant results in the top five from 26 to 49. That was a best case, since the word list was written for those same terms and AI checkers did the scoring.

I did not add that word search to the site. It helped find passages offline, and 19 subjects now have a prepared list that comes first when someone searches for them. One of those subjects is suicide. A search for it shows a helpline message first, and its words are not stored.

## Limits

- No scholar of the field has reviewed the search quality yet.
- Reader votes suggest changes, and an editor approves each one. The site does not learn by itself.
- There are no accounts, cookies or visitor identifiers, because readers may be minors. I can count page views, not people.
- Modern subjects without a prepared list can still return weak results.

## How it was built

I set the requirements, chose between the options, judged the results and approved every release. AI coding agents wrote the code and its 557 automated tests, and did much of the reading and checking of texts. The first version was finished on 11 December 2026, and the site went public a week later.

An AI product earns trust by the failures it makes impossible.

**Contact:** George P, gparampil@hotmail.com
