# Code samples

Two short excerpts trimmed from the site's code, each with its tests. Neither needs any packages or network access. Run the commands from the folder that contains `samples`.

## Exact rescore

A vector index working on compressed vectors gives approximate scores: in the site's index a vector compared with itself scores 0.72, not 1.0. The search therefore uses the index only to pick candidates, fetches their stored vectors in batches of 20, recomputes cosine similarity, and applies the 0.80 score floor to those exact scores. If ids come back but no vectors do, it raises an error instead of reporting no results. The tests use a small fake index.

    node --test samples/exact-rescore/rescore.test.mjs

## Approved paraphrase

A plain-English paraphrase is stored with the sha256 hash of the exact original it was approved against. If the original text later changes, the build stops until the paraphrase has been reviewed again. The text in the tests is made up.

    python -m unittest discover -s samples/approved-paraphrase
