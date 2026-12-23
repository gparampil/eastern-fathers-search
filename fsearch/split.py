"""Split a source volume into citable passages.

Pipeline per volume (see profiles.py for the per-volume facts):
  1. strip PDF page markers and running footers
  2. cut the text into works and units (book / homily / letter / hymn ...),
     skipping editorial text (introductions, prefaces, indexes, title pages)
  3. cut each unit into paragraphs (printed section numbers, else blank lines
     or short wrapped lines), merge slivers, split overlong paragraphs
  4. emit one JSON record per passage with a stable id and a readable citation

Usage:
  python -m fsearch.split --source DIR [--slug SLUG ...] [--out data/passages]
"""
import argparse
import json
import os
import re
from bisect import bisect_right
import sys

from . import ROOT, utf8_stdout
from .miniyaml import parse_records
from .profiles import EXCLUDED_AUTHORS, EXCLUSION_REASON, PROFILES
from .textutil import roman_to_int, slugify
from .textsources import HAND_CORRECTED, TEXT_SOURCES

RULE = re.compile(r"^[—–\-_=]{6,}$")
BARE_NUM = re.compile(r"^(\d{1,4}|[ivxlc]{1,6})$")
MARKER = re.compile(r"^--- Page \d+ ---$")
NAV = re.compile(r"^Previous Page\s*Table Of Contents\s*Next Page$", re.I)
UNIT_GENERIC = re.compile(
    r"^(Book|Letter|Homily|Chapter|Instruction|Hymn|Demonstration)\s+([IVXLCDM]+)\.?$")
UNIT_ORDINAL = re.compile(r"^(first|second|third)\s+instruction\.$", re.I)
ORD = {"first": 1, "second": 2, "third": 3}
NUMBERED = re.compile(r"^(\d{1,3})\.\s+(\S.*)$")
BARE_ROMAN = re.compile(r"^([IVXLCDM]+)\.(?:\(Resp\..*)?$")
DEMO = re.compile(r"^Demonstration\s+([IVXLCDM]+)\.\s*—\s*(.*)$")
REFRAIN = re.compile(r"^(R\.,?\s|\(?Resp\.?\s?-|Resp\.\s?-)")
SKIP_TRIGGER = re.compile(r"^(Introduction|Preface|The Argument|Argument)\.?$", re.I)
FOOTNOTE_DIGITS = re.compile(r"(?<=[A-Za-z’'.,;:!?)\]])\d{1,3}(?=[\s,.;:!?)\]\"”’-]|$)")
SECT = re.compile(r"^§\s?(\d{1,3})\.\s*(.*)$")
SIMPLE_UNITS = {
    "lecture": (re.compile(r"^(Lecture)\s+([IVXLCDM]+)\.\s*(.*)$"), "Lecture"),
    "oration": (re.compile(r"^(Oration)\s+([IVXLCDM]+)\.\s*(.*)$"), "Oration"),
    "dialogue": (re.compile(r"^(Dialogue)\s+([IVXLCDM]+)\.\s*[—–-]*\s*(.*)$"), "Dialogue"),
    "section": (re.compile(r"^(Section)\s+([IVXLCDM]+)\.\s*(.*)$"), "Section"),
    "epistle": (re.compile(r"^(Ep\.)\s+([IVXLCDM]+)\.\s*(.*)$"), "Letter"),
}
ROMTITLE = re.compile(r"^([IVXLC]{1,9})\.\s+(\S.*)$")
DASH_UNITS = {
    "chapdash": re.compile(r"^(Chapter)\s+([IVXLCDM]+)\.\s*[—–-]+\s*(.*)$"),
    "chaptitle": re.compile(r"^(Chapter)\s+([IVXLCDM]+)\.\s*[—–-]+\s*(.*)$"),
    "letterdash": re.compile(r"^(Letter)\s+([IVXLCDM]+)\.\s*[—–-]+\s*(.*)$"),
}
MIN_CHARS = 60
MERGE_BELOW = 280
SPLIT_ABOVE = 2400
SPLIT_TARGET = 1500
EDITORIAL_WARN = []


class SplitError(Exception):
    pass


def read_lines(path):
    with open(path, encoding="utf-8", errors="replace") as fh:
        text = fh.read()
    text = text.replace("\xa0", " ").replace("­", "")
    return [ln.rstrip() for ln in text.split("\n")]


def strip_pdf_furniture(lines):
    """Return [(lineno, text)] with page markers and running footers removed.

    Footer layout in these files: ... body / <page number> / <running title> /
    --- Page N ---. Both footer lines go.
    """
    drop = set()
    for i, ln in enumerate(lines):
        if not MARKER.match(ln.strip()):
            continue
        drop.add(i)
        k = i - 1
        while k >= 0 and not lines[k].strip():
            k -= 1
        if k < 0:
            continue
        if BARE_NUM.match(lines[k].strip()):
            drop.add(k)
            continue
        j = k - 1
        while j >= 0 and not lines[j].strip():
            j -= 1
        if j >= 0 and BARE_NUM.match(lines[j].strip()) and len(lines[k].strip()) < 90:
            drop.add(j)
            drop.add(k)
    return [(i + 1, ln) for i, ln in enumerate(lines) if i not in drop]


def add_footer_headings(lines, cleaned, markers, pattern):
    """Some PDF dumps print a heading (Book VI.) only as the running footer of its page.

    Where a footer title matching `pattern` first appears and no heading line with
    the same start sits in the page body, insert it at the start of that page.
    """
    rx = re.compile(pattern)
    inserts, last = [], None
    prev = 0  # line number (1-based) of the previous page marker; 0 = file start
    body_by_page = {}
    for n, t in cleaned:
        body_by_page.setdefault(bisect_right(markers, n), []).append(t.strip())
    for pi, mk in enumerate(markers):
        k = mk - 2
        while k >= 0 and not lines[k].strip():
            k -= 1
        title = None
        if k >= 0:
            if BARE_NUM.match(lines[k].strip()):
                pass
            else:
                j = k - 1
                while j >= 0 and not lines[j].strip():
                    j -= 1
                if j >= 0 and BARE_NUM.match(lines[j].strip()) and len(lines[k].strip()) < 90:
                    title = lines[k].strip()
        if title and rx.match(title) and title != last:
            body = body_by_page.get(pi, [])
            if not any(b == title or (len(title) > 20 and b.startswith(title[:20])) for b in body):
                inserts.append((prev, title))
        if title and rx.match(title):
            last = title
        prev = mk
    if not inserts:
        return cleaned
    out = list(cleaned) + inserts
    out.sort(key=lambda x: (x[0], 0 if x in inserts else 1))
    return out


def is_title_like(s):
    s = s.strip()
    return bool(s) and len(s) < 110 and (s == s.lower() or s.isupper()) and re.search(r"[A-Za-z]", s)


def find_events(cleaned, profile, volume):
    """Return {lineno: event} where event is ('work', key) / ('skip',)."""
    events, titles_consumed = {}, set()
    for kind, line, check, key in profile.get("anchors", []):
        match = [t for n, t in cleaned if n == line]
        if not match or check not in match[0]:
            raise SplitError("%s: anchor line %d does not contain %r (got %r)" % (
                volume, line, check, match[0][:60] if match else None))
        events[line] = ("work", key) if kind == "work" else ("skip",)
    first = min([ln for _, ln, *_ in profile.get("anchors", [])] or [0])
    for pat in profile.get("end_re", []):
        rx = re.compile(pat)
        for n, t in cleaned:
            if n > first and rx.match(t.strip()) and n not in events:
                events[n] = ("skip",)
    if profile.get("auto_rules"):
        works = profile["works"]
        for idx, (n, t) in enumerate(cleaned):
            if RULE.match(t.strip()):
                lines = []
                j = idx - 1
                while j >= 0 and len(lines) < 4:
                    prev = cleaned[j][1]
                    if not prev.strip():
                        if lines:
                            break
                        j -= 1
                        continue
                    if not is_title_like(prev):
                        break
                    lines.append((cleaned[j][0], prev.strip()))
                    j -= 1
                if not lines:
                    continue
                lines.reverse()
                title = " ".join(x[1] for x in lines).lower()
                key = next((w[0] for w in works if w[0] in title), None)
                if key is None:
                    continue
                events[lines[0][0]] = ("work", key)
                for ln_no, _ in lines:
                    titles_consumed.add(ln_no)
                titles_consumed.add(n)
    for pat in profile.get("skip_markers", []):
        rx = re.compile(pat)
        for n, t in cleaned:
            if rx.match(t.strip()) and n not in events:
                events[n] = ("skip", "soft")
    return events, titles_consumed


def work_info(profile, key):
    for w in profile["works"]:
        if w[0] == key:
            return w
    raise SplitError("unknown work key %r" % key)


class Unit:
    def __init__(self, kind, number, label, slug, title=None, rest="", summary=False):
        self.kind, self.number, self.label, self.slug, self.title = kind, number, label, slug, title
        self.rest, self.summary = rest, summary  # rest: text on the heading line itself
        self.lines = []


def unit_from_line(s, mode, wkind):
    if mode == "sect":
        m = SECT.match(s)
        if m:
            n = int(m.group(1))
            return Unit("section", n, "§%d" % n, "s-%d" % n, rest=m.group(2), summary=True)
    if mode in SIMPLE_UNITS:
        rx, kind = SIMPLE_UNITS[mode]
        m = rx.match(s)
        if m:
            n = roman_to_int(m.group(2))
            return Unit(kind.lower(), n, "%s %d" % (kind, n), "%s-%d" % (kind.lower(), n),
                        title=m.group(3).strip() or None)
    if mode in DASH_UNITS:
        m = DASH_UNITS[mode].match(s)
        if m:
            n = roman_to_int(m.group(2))
            k = m.group(1)
            return Unit(k.lower(), n, "%s %d" % (k, n), "%s-%d" % (k.lower(), n), rest=m.group(3),
                        summary=(mode != "chaptitle"))
    m = UNIT_GENERIC.match(s)
    if m:
        n = roman_to_int(m.group(2))
        k = m.group(1)
        return Unit(k.lower(), n, "%s %d" % (k, n), "%s-%d" % (k.lower(), n))
    m = UNIT_ORDINAL.match(s)
    if m:
        n = ORD[m.group(1).lower()]
        return Unit("instruction", n, "Instruction %d" % n, "instruction-%d" % n)
    if mode == "bare":
        m = BARE_ROMAN.match(s)
        if m:
            n = roman_to_int(m.group(1))
            return Unit(wkind.lower(), n, "%s %d" % (wkind, n), "%s-%d" % (wkind.lower(), n))
    if mode == "titled" and re.match(r"^On [A-Za-z][A-Za-z ,'’-]{3,50}\.$", s):
        t = s.rstrip(".")
        return Unit("homily", None, t, slugify(t))
    if mode == "demo":
        m = DEMO.match(s)
        if m:
            n = roman_to_int(m.group(1))
            return Unit("demonstration", n, "Demonstration %d" % n, "demonstration-%d" % n, m.group(2).rstrip("."))
        if s == "Letter of an Inquirer.":
            return Unit("letter", None, "Letter of an Inquirer", "letter-of-an-inquirer")
    return None


def alias_unit(s, profile):
    """Headings the dump prints in a one-off shape, named in profile["unit_alias"]."""
    for pat, (kind, number, label) in profile.get("unit_alias", {}).items():
        if re.match(pat, s):
            slug = "%s-%d" % (kind, number) if number else slugify(label)
            return Unit(kind, number, label, slug)
    return None


def extra_unit(s, wslug, counters):
    """Heading shapes that only some Chrysostom works use."""
    low = s.lower()
    if low == "eulogy." and wslug == "ignatius":
        return Unit("eulogy", None, "Eulogy", "eulogy")
    if wslug == "olympias" and re.match(r"^to (my lady|olympias)\.$", low) and not s[0].isupper():
        counters["olympias"] = counters.get("olympias", 0) + 1
        n = counters["olympias"]
        return Unit("letter", n, "Letter %d" % n, "letter-%d" % n)
    if wslug == "innocent" and re.match(r"^(letter from st\. john chrysostom to innocent|to innocent|to the beloved brother john)", low) and not s[0].isupper():
        counters["innocent"] = counters.get("innocent", 0) + 1
        n = counters["innocent"]
        return Unit("letter", n, "Letter %d" % n, "letter-%d" % n)
    if wslug == "eutropius" and False:
        return None
    return None


def segment(cleaned, profile, volume, markers=()):
    events, consumed = find_events(cleaned, profile, volume)
    style = profile["style"]
    works = []  # list of dict(work info, units)
    cur_work, cur_unit, skipping = None, None, True
    intro_skip = False  # editorial block inside a work; ends at a unit heading or a "1." line
    counters = {}
    prefix = None
    soft = False  # a skip from a marker pattern ends at the next unit heading
    start_line = profile.get("start_line", 0)
    dyn = profile.get("dynamic_works")
    title_rx = re.compile(dyn["title_re"]) if dyn else None
    last_title, seen_titles, cur_line, title_line = None, {}, [0], [None]

    def new_dynamic_work(mode=None, title=None, from_line=None):
        """Start a work found by title line. Lines printed after the title line but
        before the first numbered unit belong to the new work, not to the previous
        one: they are taken back from the previous work and kept only when the title
        matches dynamic_works["keep_preamble"] (e.g. a Preface)."""
        title = title or last_title or "Text"
        pre = []
        if works and works[-1]["units"] and title_line[0] is not None:
            for u in reversed(works[-1]["units"]):
                keep = [(ln, tx) for ln, tx in u.lines if ln < title_line[0]]
                pre = [(ln, tx) for ln, tx in u.lines if ln >= title_line[0]] + pre
                u.lines = keep
                if keep or pre == []:
                    break
                works[-1]["units"].remove(u)
        seen_titles[title] = seen_titles.get(title, 0) + 1
        if seen_titles[title] > 1:
            title = "%s (version %d)" % (title, seen_titles[title])
        w = {"key": title, "title": title, "slug": slugify(title)[:60], "unit_kind": "Chapter",
             "mode": mode or dyn.get("mode", "chaptitle"), "units": [], "start": cur_line[0]}
        works.append(w)
        keep_re = dyn.get("keep_preamble")
        if pre and keep_re and re.match(keep_re, title):
            body = [(ln, tx) for ln, tx in pre[1:] if tx.strip()]
            if body:
                u = Unit("section", None, "Preface", "preface")
                u.lines = body
                w["units"].append(u)
        return w

    for n, t in cleaned:
        s = t.strip()
        if n < start_line:
            continue
        cur_line[0] = n
        if title_rx and s and len(s) < 130 and title_rx.match(s):
            last_title = s
            title_line[0] = n
        if dyn and s and len(s) < 130 and dyn.get("starters") and any(re.match(r, s) for r in dyn["starters"]):
            # a text with no numbered units: starts at its title line
            cur_line[0] = n
            title_line[0] = n
            cur_work = new_dynamic_work(mode="generic", title=s)
            cur_work["unit_kind"] = "Section"
            cur_work["starter"] = True
            cur_unit, skipping, prefix, soft = None, False, None, False
            continue
        ev = events.get(n)
        if ev:
            if ev[0] == "skip":
                skipping, cur_unit = True, None
                soft = len(ev) > 1
                cur_work = cur_work  # keep until next work event
                continue
            info = work_info(profile, ev[1])
            cur_work = {"key": ev[1], "title": info[1], "slug": info[2],
                        "unit_kind": info[3] if len(info) > 3 else None,
                        "mode": info[4] if len(info) > 4 else "generic", "units": [], "start": n}
            works.append(cur_work)
            cur_unit, skipping, intro_skip, prefix = None, False, False, None
            if n in consumed:
                continue
        if n in consumed or RULE.match(s):
            continue
        if s and profile.get("drop_lines") and re.match(profile["drop_lines"], s):
            continue
        if skipping and soft and s and cur_work is not None and profile.get("resume_on_unit"):
            u0 = unit_from_line(s, cur_work["mode"], cur_work["unit_kind"]) or alias_unit(s, profile)
            if u0:
                skipping, soft, cur_unit = False, False, None
        if profile.get("sequential") and skipping and s and len(works) < len(profile["works"]):
            # volumes of homilies on successive books: after a title page the next
            # "Homily I." starts the next work in the order the profile lists them
            info = profile["works"][len(works)]
            u1 = unit_from_line(s, info[4] if len(info) > 4 else "generic", info[3] if len(info) > 3 else None)
            if u1 and u1.number == 1:
                cur_work = {"key": info[0], "title": info[1], "slug": info[2],
                            "unit_kind": info[3] if len(info) > 3 else None,
                            "mode": info[4] if len(info) > 4 else "generic", "units": []}
                works.append(cur_work)
                cur_unit, skipping, intro_skip = None, False, False
        if dyn and (cur_work is None or (cur_work.get("starter") and last_title != cur_work["title"])) \
                and s and not RULE.match(s):
            u0 = unit_from_line(s, dyn.get("mode", "chaptitle"), "Chapter")
            if u0 and u0.number == 1 and u0.kind not in profile.get("prefix_kinds", ()):
                cur_work = new_dynamic_work()
                cur_unit, skipping, prefix = None, False, None
        if skipping or cur_work is None:
            continue
        if re.match(r"^translated (with introduction,? and notes )?by$", s) and cur_unit is not None:
            # a title page for the next work: trim its title lines off this unit
            page_start = max([m for m in markers if m < n] or [0])
            while cur_unit.lines and cur_unit.lines[-1][0] > page_start:
                cur_unit.lines.pop()
            skipping = True
            continue
        if NAV.match(s):
            continue
        if intro_skip:
            m1 = NUMBERED.match(s)
            if not (m1 and m1.group(1) == "1") and not (
                    s and (unit_from_line(s, cur_work["mode"], cur_work["unit_kind"])
                           or extra_unit(s, cur_work["slug"], counters))):
                continue
            intro_skip = False
        if s and (re.match(r"^introduction\b", s, re.I) and (cur_unit is None or not cur_unit.lines)
                  or re.match(r"^Letters [IVXLC]+[.,]", s)):
            intro_skip = True
            continue
        unit = None
        if (s and cur_work["key"] in profile.get("renumber_on_reset", ()) and cur_unit is not None
                and cur_unit.number and re.match(r"^1\. ", s)
                and any(re.match(r"^2\. ", x) for _, x in cur_unit.lines)):
            # the source lost the headings of hymns XV-XIX: a stanza "1." after
            # stanza 2 or later is the start of the next hymn
            k = cur_unit.number + 1
            unit = Unit("hymn", k, "Hymn %d" % k, "hymn-%d" % k)
            cur_unit = unit
            cur_work["units"].append(unit)
            cur_unit.lines.append((n, s))
            continue
        if s:
            unit = unit_from_line(s, cur_work["mode"], cur_work["unit_kind"]) or \
                extra_unit(s, cur_work["slug"], counters) or alias_unit(s, profile)
            m_rt = ROMTITLE.match(s) if (not unit and cur_work["mode"] == "romtitle") else None
            if m_rt and roman_to_int(m_rt.group(1)) == (cur_unit.number + 1 if cur_unit and cur_unit.number else 1):
                k = roman_to_int(m_rt.group(1))
                unit = Unit(cur_work["unit_kind"].lower(), k, "%s %d" % (cur_work["unit_kind"], k),
                            "%s-%d" % (cur_work["unit_kind"].lower(), k), title=m_rt.group(2))
            if unit and unit.kind in profile.get("prefix_kinds", ()):
                prefix = (unit.label, unit.slug)  # e.g. "Book 2": prefixes the section units
                cur_unit = None
                continue
            if unit and prefix and unit.kind in profile.get("prefix_apply", ("section",)):
                unit.label = "%s, %s" % (prefix[0], unit.label)
                unit.slug = "%s-%s" % (prefix[1], unit.slug)
        if unit and dyn and unit.number == 1 and unit.kind not in profile.get("prefix_kinds", ()) \
                and cur_work["units"] and (cur_unit is None or (cur_unit.number or 0) > 1
                                           or (cur_work["mode"] == "generic" and cur_unit.number is None)):
            # numbering starts over: the next text of the volume begins here
            cur_work = new_dynamic_work()
            prefix = None
        if unit:
            cur_unit = unit
            cur_work["units"].append(unit)
            if unit.rest:
                unit.lines.append((n, unit.rest))
            continue
        if cur_unit is None:
            if not s:
                continue
            cur_unit = Unit("section", None, "Text", "text")
            cur_work["units"].append(cur_unit)
        cur_unit.lines.append((n, s))
    return works


def dehyphenate(lines):
    out = []
    for n, s in lines:
        if not s:
            continue
        if out and s and out[-1][1].endswith("-") and not out[-1][1].endswith("--") \
                and re.search(r"[A-Za-z]-$", out[-1][1]) and s[0].islower():
            pn, ps = out[-1]
            out[-1] = (pn, ps[:-1] + s)
        else:
            out.append((n, s))
    return out


def clean_footnote_digits(text):
    return FOOTNOTE_DIGITS.sub("", text)


def drop_editorial_prefix(unit_lines, multiline_subtitle=False):
    """Remove an editor's Introduction / Argument block, and a subtitle, that
    sit between a unit heading and the first printed section number.

    Returns (title, lines)."""
    lines = list(unit_lines)
    trig = next((i for i, (_, s) in enumerate(lines[:6]) if SKIP_TRIGGER.match(s)), None)
    first_num = next((i for i, (_, s) in enumerate(lines[:80]) if NUMBERED.match(s) and NUMBERED.match(s).group(1) == "1"), None)
    title = None
    if trig is not None and first_num is not None and first_num > trig:
        return None, lines[first_num:]
    if first_num is not None and 0 < first_num <= 14:
        head = [s for _, s in lines[:first_num] if s]
        if head and len(" ".join(head)) < 700:
            title = " ".join(head)
        return title, lines[first_num:]
    if multiline_subtitle and lines:
        k = 0
        while k < len(lines) and not lines[k][1]:
            k += 1
        if k < len(lines) and re.match(r"^(Against|On|Concerning|To those) ", lines[k][1]):
            for e in range(k, min(k + 4, len(lines))):
                if re.search(r"[.!?]$", lines[e][1]):
                    return " ".join(x[1] for x in lines[k:e + 1]), lines[e + 1:]
    # subtitle only: short first line(s) like "To Eustathius the Philosopher."
    nonblank = [(i, s) for i, (_, s) in enumerate(lines[:3]) if s]
    if nonblank and len(nonblank[0][1]) < 100 and re.match(r"^(To |Basil to |Without address|Libanius to|On |Concerning )", nonblank[0][1]):
        return nonblank[0][1], lines[nonblank[0][0] + 1:]
    return None, lines


def drop_summary(unit_lines, limit=14):
    """An editor's summary follows a section heading ("§2. Evil no part of ..."). It
    ends at the first line that closes a sentence. Returns (title, remaining lines)."""
    lines = list(unit_lines)
    body = [(i, s) for i, (_, s) in enumerate(lines) if s]
    for k, (i, s) in enumerate(body[:limit]):
        if re.search(r"\.[\)\u201d\u2019\"]?$", s) and not re.search(r"\b[A-Z]\.$", s):
            title = " ".join(x for _, x in body[:k + 1])
            return re.sub(r"(\w)- (?=\w)", r"\1", title), lines[i + 1:]
    return None, lines


def paragraphs(unit_lines, style, drop_refrain, implicit_first=False):
    """Return [(sec, text)] paragraphs. sec is a printed number or None."""
    lines = [(n, s) for n, s in unit_lines]
    if drop_refrain:
        lines = [(n, s) for n, s in lines if not REFRAIN.match(s)]
    paras = []
    if style == "plain":
        for _, s in lines:
            if not s:
                continue
            m = NUMBERED.match(s)
            if m:
                paras.append((int(m.group(1)), m.group(2).strip()))
            else:
                paras.append((None, s))
        return paras
    lines = dehyphenate(lines)
    body = [s for _, s in lines if s]
    if not body:
        return []
    widths = sorted(len(s) for s in body)
    wrap = widths[int(len(widths) * 0.9)] if widths else 80
    sec, buf = (1 if implicit_first else None), []

    def flush():
        nonlocal buf
        if buf:
            paras.append((sec, " ".join(buf)))
        buf = []

    for _, s in lines:
        if not s:
            continue
        m = NUMBERED.match(s)
        if m and ((sec is None and int(m.group(1)) == 1) or (sec is not None and (sec < int(m.group(1)) <= sec + 3 or int(m.group(1)) == 1))):
            flush()
            sec = int(m.group(1))
            s = m.group(2)
        buf.append(s)
        if len(s) < 0.6 * wrap and re.search(r"[.!?:”\"’)]$", s):
            flush()
            if sec is not None:
                paras_last = paras[-1] if paras else None
    flush()
    return paras


def split_long(text):
    if len(text) <= SPLIT_ABOVE:
        return [text]
    parts, rest = [], text
    while len(rest) > SPLIT_ABOVE:
        cut = rest.rfind(". ", int(SPLIT_TARGET * 0.6), SPLIT_ABOVE)
        if cut == -1:
            cut = rest.rfind(" ", SPLIT_TARGET, SPLIT_ABOVE)
        cut = cut + 1 if cut != -1 else SPLIT_TARGET
        parts.append(rest[:cut].strip())
        rest = rest[cut:].strip()
    if rest:
        parts.append(rest)
    return parts


def build_chunks(paras):
    """Merge slivers (<MERGE_BELOW) into the next paragraph of the same section."""
    merged = []
    for sec, text in paras:
        text = re.sub(r"\s+", " ", text).strip()
        if not text:
            continue
        if merged and len(merged[-1][1]) < MERGE_BELOW and (merged[-1][0] == sec or sec is None):
            merged[-1] = (merged[-1][0], merged[-1][1] + " " + text)
        else:
            merged.append((sec, text))
    if len(merged) > 1 and len(merged[-1][1]) < MERGE_BELOW:
        sec, last = merged.pop()
        merged[-1] = (merged[-1][0], merged[-1][1] + " " + last)
    chunks = []
    for sec, text in merged:
        for part in split_long(text):
            chunks.append((sec, part))
    return chunks


def citation(author_short, work_title, unit, sec, seq, part, parts_in_sec):
    bits = [author_short + ", " + work_title]
    if unit.label and unit.label != "Text":
        bits.append(unit.label)
    if sec is not None:
        loc = "sec %d" % sec
        if parts_in_sec > 1:
            loc += " (part %d)" % part
    else:
        loc = "para %d" % seq
    bits.append(loc)
    return ", ".join(bits)


def split_scan_volume(source_dir, slug, profile):
    from . import scan
    cleaned = scan.clean_lines(read_lines(os.path.join(source_dir, slug + ".txt")), profile)
    records, seen_ids = [], set()
    for entry in scan.segment(cleaned, profile, slug):
        w = entry["w"]
        author, author_short = w.get("author", (profile["author"], profile["author_short"]))
        for unit in entry["units"]:
            paras = [(None, t) for t in scan.paragraph_texts(unit["lines"], profile.get("join_blank", False))]
            seq = 0
            for _, text in build_chunks(paras):
                if len(text) < MIN_CHARS:
                    continue
                seq += 1
                pid = "%s:%s:%s:p%d" % (profile["short"], w["slug"], unit["slug"], seq)
                k = 2
                while pid in seen_ids:
                    pid = "%s:%s:%s:p%d-%d" % (profile["short"], w["slug"], unit["slug"], seq, k)
                    k += 1
                seen_ids.add(pid)
                bits = [author_short + ", " + w["title"]]
                if unit["label"] != "Text" and unit["slug"] != "text":
                    bits.append(unit["label"])
                bits.append("para %d" % seq)
                records.append({
                    "id": pid, "source": slug, "author": author, "author_short": author_short,
                    "work": w["title"], "unit": unit["label"], "unit_title": _short_title(unit["title"]),
                    "sec": None, "citation": ", ".join(bits), "text": text})
    return records


def split_volume(source_dir, slug):
    profile = PROFILES[slug]
    if profile["style"] == "scan":
        return split_scan_volume(source_dir, slug, profile)
    lines = read_lines(os.path.join(source_dir, slug + ".txt"))
    if profile.get("bracket_sections"):
        lines = [re.sub(r"^\[(\d+)\.\]\s*", r"\1. ", ln) for ln in lines]
    markers = [i + 1 for i, ln in enumerate(lines) if MARKER.match(ln.strip())]
    if profile["style"] == "pdf":
        cleaned = strip_pdf_furniture(lines)
        if profile.get("footer_units"):
            cleaned = add_footer_headings(lines, cleaned, markers, profile["footer_units"])
    else:
        cleaned = [(i + 1, ln) for i, ln in enumerate(lines)]
    works = segment(cleaned, profile, slug, markers)
    records = []
    seen_ids = set()
    for w in works:
        author, author_short = profile["author"], profile["author_short"]
        for first_line, a_name, a_short in profile.get("author_ranges", []):
            if w.get("start", 0) >= first_line:
                author, author_short = a_name, a_short
        ov = profile.get("author_overrides", {}).get(w["key"])
        if ov:
            author, author_short = ov
        for unit in w["units"]:
            if unit.summary:
                title, ulines = drop_summary(unit.lines)
            else:
                title, ulines = drop_editorial_prefix(unit.lines, profile.get("multiline_subtitle", False)) if profile["style"] == "pdf" else (None, unit.lines)
            if profile["style"] == "plain":
                ulines = [(n, s) for n, s in ulines if not NAV.match(s)]
                if profile.get("footnote_digits"):
                    ulines = [(n, clean_footnote_digits(s)) for n, s in ulines]
            implicit = profile.get("implicit_first_section", False)
            if implicit == "auto":
                # the first section carries no printed number; only assume it when
                # this unit prints a "2." of its own
                implicit = any(re.match(r"^2\.\s", x) for _, x in ulines)
            paras = paragraphs(ulines, profile["style"], profile["style"] == "plain", implicit)
            chunks = build_chunks(paras)
            seq = 0
            sec_counts = {}
            for sec, _ in chunks:
                sec_counts[sec] = sec_counts.get(sec, 0) + 1
            sec_seen = {}
            for sec, text in chunks:
                if len(text) < MIN_CHARS:
                    continue
                seq += 1
                sec_seen[sec] = sec_seen.get(sec, 0) + 1
                pid = "%s:%s:%s:p%d" % (profile["short"], w["slug"], unit.slug, seq)
                if pid in seen_ids:  # a heading seen twice in one work: keep ids unique
                    k = 2
                    while "%s-%d" % (pid, k) in seen_ids:
                        k += 1
                    pid = "%s-%d" % (pid, k)
                seen_ids.add(pid)
                records.append({
                    "id": pid,
                    "source": slug,
                    "author": author,
                    "author_short": author_short,
                    "work": w["title"],
                    "unit": unit.label,
                    "unit_title": _short_title(unit.title or title),
                    "sec": sec,
                    "citation": citation(author_short, w["title"], unit, sec, seq,
                                         sec_seen[sec], sec_counts[sec]),
                    "text": text,
                })
    return records


def _short_title(t):
    """Editorial argument paragraphs are not titles; keep only short ones."""
    return t if t and len(t) <= 140 else None


def write_jsonl(records, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        for r in records:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


EXCLUDED_FILE = os.path.join(ROOT, "data", "excluded-authors.yaml")
MANIFEST_FILE = os.path.join(ROOT, "data", "manifest.json")


def drop_excluded(records):
    """Return (kept, {author: count}) with passages by excluded authors removed."""
    kept, dropped = [], {}
    for r in records:
        if r["author"] in EXCLUDED_AUTHORS:
            dropped[r["author"]] = dropped.get(r["author"], 0) + 1
        else:
            kept.append(r)
    return kept, dropped


def read_exclusions(path):
    """{author: {slug: count}} from the committed yaml."""
    out = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            for rec in parse_records(fh.read()):
                counts = {}
                for item in rec.get("dropped_by_volume", []) or []:
                    slug, _, n = item.rpartition("=")
                    counts[slug] = int(n)
                out[rec["author"]] = counts
    return out


def write_exclusions(path, by_author, manifest_path=None):
    """Write data/excluded-authors.yaml (and the summary in the manifest)."""
    rows = []
    for author in sorted(set(EXCLUDED_AUTHORS) | set(by_author)):
        counts = {k: v for k, v in sorted(by_author.get(author, {}).items()) if v}
        rows.append({"author": author, "reason": EXCLUDED_AUTHORS.get(author, EXCLUSION_REASON),
                     "volumes": sorted(counts), "passages_dropped": sum(counts.values()),
                     "dropped_by_volume": ["%s=%d" % kv for kv in sorted(counts.items())]})
    lines = ["# Authors left out of the corpus (owner decision 2026-12-11: Latin West writers).",
             "# Generated by `python -m fsearch.split`; one record per author. A work by any of",
             "# these authors is split like the rest and then dropped, so the counts are real.", ""]
    for r in rows:
        lines.append("- author: %s" % r["author"])
        lines.append('  reason: "%s"' % r["reason"].replace('"', "'"))
        lines.append("  volumes: [%s]" % ", ".join(r["volumes"]))
        lines.append("  passages_dropped: %d" % r["passages_dropped"])
        lines.append("  dropped_by_volume: [%s]" % ", ".join(r["dropped_by_volume"]))
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")
    if manifest_path and os.path.exists(manifest_path):
        with open(manifest_path, encoding="utf-8") as fh:
            m = json.load(fh)
        m["excluded_authors"] = [{k: r[k] for k in ("author", "reason", "volumes", "passages_dropped")}
                                 for r in rows]
        with open(manifest_path, "w", encoding="utf-8") as fh:
            json.dump(m, fh, ensure_ascii=False, indent=2)
    return rows


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--slug", action="append")
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "passages"))
    ap.add_argument("--exclusions", default=EXCLUDED_FILE)
    ap.add_argument("--manifest", default=MANIFEST_FILE)
    args = ap.parse_args(argv)
    by_author = read_exclusions(args.exclusions)
    for slug in args.slug or list(PROFILES):
        if slug in TEXT_SOURCES:
            print("%s: kept as committed (transcription, see fsearch/textsources.py)" % slug)
            continue
        if slug in HAND_CORRECTED:
            print("%s: kept as committed (scan cleaned by hand, see fsearch/textsources.py)" % slug)
            continue
        recs, dropped = drop_excluded(split_volume(args.source, slug))
        write_jsonl(recs, os.path.join(args.out, slug + ".jsonl"))
        for author in by_author:  # this volume's counts are recomputed
            by_author[author].pop(slug, None)
        for author, n in dropped.items():
            by_author.setdefault(author, {})[slug] = n
        print("%s: %d passages, %d chars%s" % (slug, len(recs), sum(len(r["text"]) for r in recs),
              ", dropped %s" % dropped if dropped else ""))
    write_exclusions(args.exclusions, by_author, args.manifest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
