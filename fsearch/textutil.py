"""Shared text rules. The JavaScript in site/search.js mirrors tokenize/stem
exactly; the index JSON carries the stopword list so there is one definition."""
import re
import unicodedata

STOPWORDS = sorted("""
a about after all also am an and any are as at be been but by can could did do does
for from had has have he her him his how i if in into is it its me my no nor not of
on or our out shall she should so than that the their them then there these they
this those thou thee thy thine ye you your to too unto upon was we were what when
where which who whom whose why will with would yet
""".split())

_STOP = frozenset(STOPWORDS)
_TOKEN = re.compile(r"[a-z0-9]+")


def fold(text):
    """Lowercase and strip diacritics (e.g. Hexaemeron spelled with ae ligature)."""
    text = text.replace("æ", "ae").replace("œ", "oe").replace("Æ", "ae")
    text = unicodedata.normalize("NFKD", text)
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def stem(word):
    """Deliberately tiny and rule-for-rule identical to search.js."""
    w = word
    if len(w) > 4 and w.endswith("ies"):
        w = w[:-3] + "y"
    elif len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        w = w[:-1]
    if len(w) > 5 and w.endswith("ing"):
        w = w[:-3]
    elif len(w) > 4 and w.endswith("ed"):
        w = w[:-2]
    if len(w) > 4 and w.endswith("e"):
        w = w[:-1]
    return w


def tokenize(text):
    """Normalised, stemmed, stopword-free tokens in order (duplicates kept)."""
    out = []
    for raw in _TOKEN.findall(fold(text)):
        if len(raw) < 2 or raw in _STOP:
            continue
        out.append(stem(raw))
    return out


def roman_to_int(s):
    vals = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
    total, prev = 0, 0
    for ch in reversed(s.upper()):
        v = vals[ch]
        total += -v if v < prev else v
        prev = max(prev, v)
    return total


def slugify(text):
    text = re.sub(r"[^a-z0-9]+", "-", fold(text)).strip("-")
    return text or "x"
