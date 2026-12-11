"""Splitter for OCR scans (Google Books, archive.org) that have no page markers.

These files carry OCR noise: doubled spaces, "Digitized by Google" page breaks,
running headers, margin notes, and heading numerals misread ("CHAPTER m."). The
rules are deliberately forgiving: heading numbers are checked against the expected
next number and the order of the headings is trusted when the numeral is garbled.
Passages are paragraphs (blank-line separated), cleaned of hyphenation, filtered
for OCR garbage, merged and split with the same length rules as split.py.

Profile keys (style "scan"): see PROFILES in profiles.py.
"""
import re

from .textutil import roman_to_int, slugify

ARABIC_OK = re.compile(r"^\d{1,3}$")
DIGITIZED = re.compile(r"^(Digitized\s+by(\s+Google)?|Google|Goo;|Vigitized\s+by.*)\s*$", re.I)
MIN_ALPHA = 0.80


def clean_lines(raw_lines, profile):
    """[(lineno, text)] with spaces collapsed, scan furniture removed."""
    out = []
    drop_next = 0
    skip = [re.compile(p) for p in profile.get("skip_lines", [])]
    strip_prefix = re.compile(profile["strip_prefix"]) if profile.get("strip_prefix") else None
    for i, ln in enumerate(raw_lines):
        s = re.sub(r"\s+", " ", ln).strip()
        if DIGITIZED.match(s):
            drop_next = 1 if profile.get("header_after_digitized") else 0
            continue
        if s and drop_next:
            drop_next = 0  # the running header at the top of the next page
            if not re.match(profile.get("head_keep", r"^(BOOK|CHAPTER|SERMON|HOMILY)\b"), s):
                continue
        if s and any(rx.match(s) for rx in skip):
            continue
        if s and strip_prefix:
            s = strip_prefix.sub("", s)
        if s and profile.get("strip_inline"):
            s = re.sub(profile["strip_inline"], "", s).strip()
        out.append((i + 1, s))
    return out


def parse_num(text):
    text = text.strip(".,;: ")
    if re.fullmatch(r"[IVXLC]*[IVX]L", text):
        text = text[:-1] + "I"  # OCR reads a final I as L
    if re.fullmatch(r"[IVXLCl]{1,3}[mnuU]", text):
        text = text[:-1] + {"m": "III", "n": "II", "u": "II", "U": "II"}[text[-1]]
    text = text.replace("l", "I")
    if ARABIC_OK.match(text):
        return int(text)
    if re.fullmatch(r"[IVXLC]{1,7}", text):
        return roman_to_int(text)
    return None


def alpha_ratio(text):
    body = re.sub(r"\s", "", text)
    return (sum(c.isalpha() for c in body) / len(body)) if body else 0.0


def good_paragraph(text):
    words = text.split()
    if len(words) < 6:
        return True  # short bits are kept for merging; length rules drop them later
    avg = sum(len(w) for w in words) / len(words)
    return alpha_ratio(text) >= MIN_ALPHA and 3 <= avg <= 9.5


def find_start(cleaned, start_re, after):
    rx = re.compile(start_re)
    for n, s in cleaned:
        if n >= after and rx.match(s):
            return n
    raise ValueError("start pattern %r not found after line %d" % (start_re, after))


def segment(cleaned, profile, slug):
    """Return works: [{"w": work dict, "units": [unit dict]}] in file order."""
    wspecs = profile["works"]
    starts, after = [], profile.get("start_line", 0)
    for w in wspecs:
        n = find_start(cleaned, w["start"], after)
        starts.append(n)
        after = n + 1
    end_rx = re.compile(profile["end_re"]) if profile.get("end_re") else None
    end_line = 10 ** 9
    if end_rx:
        end_line = next((n for n, s in cleaned if n > starts[0] and end_rx.match(s)), end_line)
    unit_specs = [(u["kind"], re.compile(u["re"]), u.get("prefix", False)) for u in profile.get("units", [])]
    works = []
    for wi, w in enumerate(wspecs):
        lo = starts[wi]
        hi = starts[wi + 1] if wi + 1 < len(starts) else end_line
        units = []
        cur = {"label": profile.get("lead_label", "Text"), "slug": "text", "title": None, "lines": [], "number": None, "kind": None}
        units.append(cur)
        prefix = None  # (label, slug, number)
        expected = dict(profile.get("first_numbers", {}))
        for n, s in cleaned:
            if n < lo or n >= hi:
                continue
            hit = None
            if s and len(s) < 120:
                for kind, rx, is_prefix in unit_specs:
                    m = rx.match(s)
                    if m:
                        hit = (kind, m, is_prefix)
                        break
            if hit:
                kind, m, is_prefix = hit
                exp = expected.get(kind, 1)
                num = parse_num(m.group(1))
                for prefix_txt, fixed in profile.get("heading_fix", {}).items():
                    if s.startswith(prefix_txt):
                        num = fixed
                if num is not None and num == exp - 1 and exp > 1:
                    continue  # the same heading printed again (running title)
                if num is None or num < exp or num > exp + profile.get("max_jump", 5):
                    num = exp  # garbled or out-of-order numeral: trust the order of the headings
                expected[kind] = num + 1
                title = m.group(2).strip() if m.lastindex and m.lastindex >= 2 and m.group(2) else None
                label = "%s %d" % (kind.capitalize(), num)
                if is_prefix:
                    prefix = (label, "%s-%d" % (kind, num))
                    for k in list(expected):
                        if k != kind and not any(sp[0] == k and sp[2] for sp in unit_specs):
                            expected[k] = 1
                    cur = {"label": label, "slug": prefix[1], "title": title, "lines": [], "number": num, "kind": kind,
                           "prefix_only": True}
                    units.append(cur)
                    continue
                if prefix:
                    label = "%s, %s" % (prefix[0], label)
                    uslug = "%s-%s-%d" % (prefix[1], kind, num)
                else:
                    uslug = "%s-%d" % (kind, num)
                cur = {"label": label, "slug": uslug, "title": title, "lines": [], "number": num, "kind": kind}
                units.append(cur)
                continue
            cur["lines"].append((n, s))
        units = [u for u in units if u["lines"]]
        for a, b in zip(units, units[1:]):
            # headings the dump lost: the unit stands for the whole run up to the next one
            if a["number"] and b["number"] and a["kind"] == b["kind"] and "," not in a["label"] \
                    and b["number"] - a["number"] > 1:
                a["label"] = "%ss %d-%d" % (a["kind"].capitalize(), a["number"], b["number"] - 1)
        works.append({"w": w, "units": units})
    return works


def paragraph_texts(lines, join_blank=False):
    """Blank-line separated paragraphs, hyphenation removed, garbage dropped.
    join_blank: the source breaks lines at page markers, so ignore blank lines."""
    paras, cur = [], []
    for _, s in lines:
        if s:
            cur.append(s)
        elif cur and not join_blank:
            paras.append(cur)
            cur = []
    if cur:
        paras.append(cur)
    out = []
    for p in paras:
        text = ""
        for s in p:
            if text.endswith("-") and not text.endswith("--") and re.search(r"[A-Za-z]-$", text) and s[:1].islower():
                text = text[:-1] + s
            else:
                text = (text + " " + s).strip()
        if good_paragraph(text):
            out.append(text)
    return out
