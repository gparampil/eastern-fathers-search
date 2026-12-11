"""Privacy filter for anything sent to analytics (search terms, topic requests).

site/analytics.js implements the same rules; tests/test_redact.py runs both on the
same samples, and so does functions/_lib/redact.js (the server-side copy). A text is
dropped entirely (not trimmed) if it contains an @, a run of six or more digits, a phone
number written with separators (eight or more digits once spaces, dashes, dots and
brackets between digits are removed), or a URL or domain name.
"""
import re

MAX_QUERY = 80
MAX_REQUEST = 120
REDACTED = "[redacted]"

_WS = re.compile(r"[ \t\n\r\f\v ]+")
_DIGITS = re.compile(r"[0-9]{6,}")
_PHONE = re.compile(r"\+?[0-9](?:[ \t()\-]{0,2}[0-9]){7,}")
_URL = re.compile(
    r"(?:[a-z][a-z0-9+.\-]*://|\bwww\.|\b[a-z0-9\-]+\.(?:com|org|net|edu|gov|io|in|co|info|me|ly|app|dev|uk|us|xyz|ru|cn|de)\b)",
    re.IGNORECASE)


def is_sensitive(text):
    return "@" in text or bool(_DIGITS.search(text)) or bool(_PHONE.search(text)) or bool(_URL.search(text))


def normalise(text, limit):
    """Lowercase, collapse whitespace, trim, cut to `limit` characters."""
    text = _WS.sub(" ", text.lower()).strip(" ")
    return text[:limit].strip(" ")


def analytics_text(text, limit):
    """What may be sent: REDACTED, or the normalised text ('' if nothing is left)."""
    if is_sensitive(text):
        return REDACTED
    return normalise(text, limit)
