"""Volumes whose committed passages come from a hand-made transcription, not from fsearch.split.

fsearch.split leaves their files in data/passages alone (splitting the old scan again would overwrite the clean text),
and fsearch.rights records the source on their data/manifest.json rows. The translator and the printed edition are
unchanged: only the transcription is different. See NOTICE.
"""
# Scanned (OCR) volumes cleaned by hand against the page; splitting the scan again would undo the work.
HAND_CORRECTED = (
    "cyril-alexandria-commentary-luke-payne-smith-vol1",
    "cyril-alexandria-commentary-luke-payne-smith-vol2",
    "narsai-liturgical-homilies-connolly",
)
STATEMENT = "All material on this page is in the public domain - copy freely"
_BASE = "https://www.tertullian.org/fathers/"


def _source(covers="the whole volume"):
    return {"url": _BASE, "statement": STATEMENT, "covers": covers}


TEXT_SOURCES = {
    "cyril-alexandria-commentary-john-vol1-pusey": _source(),
    "cyril-alexandria-commentary-john-vol2-pusey": _source(),
    "cyril-alexandria-commentary-luke-payne-smith-vol1": _source("Sermons 1-65; Sermons 66-80 are from the scan, cleaned by hand"),
    "eusebius-proof-of-the-gospel-ferrar-vol1": _source(),
    "eusebius-proof-of-the-gospel-ferrar-vol2": _source(),
}
