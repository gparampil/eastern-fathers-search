# A plain-English paraphrase is stored with the sha256 of the exact original it was approved against.
# If the original changes, the build stops. An excerpt trimmed from the site's build script.
# Left out: the typography checks on the paraphrase, passage selection and page rendering.
import hashlib


def fail(message):
    """Stop the build."""
    raise ValueError(message)


def checked_plain(ref, text, fail):
    """The approved paraphrase of `ref`, checked against the displayed original `text`; None when it has none."""
    if "plain" not in ref and "plain_of" not in ref:
        return None
    pid = ref["id"]
    if "plain" not in ref or "plain_of" not in ref:
        fail("passage %r: `plain` and `plain_of` must appear together" % pid)
    plain = ref["plain"]
    if not plain.strip():
        fail("passage %r: blank `plain`" % pid)
    if ref["plain_of"] != hashlib.sha256(text.encode("utf-8")).hexdigest():
        fail("passage %r: the original has changed since the plain-English version was approved; "
             "the plain-English version needs a fresh review" % pid)
    return plain
