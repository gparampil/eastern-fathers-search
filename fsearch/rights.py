"""Rights gate: decide which source volumes may enter a build.

Tiers
  public-domain       -> public build (data/)
  in-copyright /
  church copyright    -> private build only (data-private/), pending written permission
  private-circulation -> never, in any mode

The gate trusts nothing it can cross-check. Two tripwires run on every volume
that the license field would admit:
  * a publication year after 1930 in the metadata (US public-domain cutoff)
  * "ALL RIGHTS RESERVED" or an ISBN in the first lines of the text
A tripwire hit overrides the license field and excludes the volume.

Usage:
  python -m fsearch.rights --source DIR [--mode public|private]
"""
import argparse
import glob
import json
import os
import re
import sys

from . import ROOT, utf8_stdout
from .miniyaml import parse_flat
from .textsources import TEXT_SOURCES

PD_VALUES = {"public-domain", "public domain"}
NEVER_MARK = "private-circulation"
PRIVATE_OK_PREFIXES = ("in-copyright", "copyright")
OUT_OF_SCOPE_TAGS = ("bible",)  # not a Church Father, whatever its license
PD_CUTOFF_YEAR = 1930  # published in the US up to 1930 is public domain in 2026
FRONT_LINES = 150
YEAR_KEYS = ("published_original", "published_translation", "published", "year")


def norm_license(value):
    return re.sub(r"\s+", " ", str(value or "").strip().lower())


def meta_years(meta):
    years = []
    for key in YEAR_KEYS:
        raw = str(meta.get(key, ""))
        if raw.lower().startswith("c") and raw[1:].isdigit():
            continue  # "c250" is the original composition date, not an edition
        m = re.fullmatch(r"(\d{4})", raw.strip())
        if m:
            years.append(int(m.group(1)))
    return years


LATE_COPYRIGHT = re.compile(r"(?:\u00a9|\(c\)|copyright)\W{0,6}(?:19[3-9]\d|20\d\d)", re.I)


def front_matter_hit(txt_path, meta_early=False):
    """Return the offending phrase when the text front matter contradicts a
    public-domain license field.

    An ISBN always counts (ISBNs date from 1970). "All rights reserved" counts
    unless the metadata gives a pre-1931 year AND the front lines carry no
    copyright notice dated after 1930 (a scan-credit year such as "digitized in
    2007" is not one), because that phrase is ordinary boilerplate on old imprints.
    """
    try:
        with open(txt_path, encoding="utf-8", errors="replace") as fh:
            front = [line for _, line in zip(range(FRONT_LINES), fh)]
    except OSError:
        return None
    blob = "\n".join(front)
    if re.search(r"\bISBN\b", blob, re.I):
        return "ISBN"
    if re.search(r"ALL RIGHTS RESERVED", blob, re.I):
        if not meta_early or LATE_COPYRIGHT.search(blob):
            return "ALL RIGHTS RESERVED"
    return None


def classify(slug, meta, txt_path, mode="public"):
    """Return (tier, included, reason). tier in public|private|never|unknown."""
    lic = norm_license(meta.get("license"))
    if meta is None or not lic:
        return "unknown", False, "no license field"
    if NEVER_MARK in lic:
        return "never", False, "license mentions private-circulation: never admitted"
    if lic in PD_VALUES:
        tags = [str(t).lower() for t in (meta.get("tags") or [])]
        if any(t in OUT_OF_SCOPE_TAGS for t in tags):
            return "public", False, "out of scope: not a Church Father text"
        late = [y for y in meta_years(meta) if y > PD_CUTOFF_YEAR]
        if late:
            return "public", False, (
                "license field says public-domain but metadata gives year %d: "
                "needs human review" % max(late))
        early = any(y <= PD_CUTOFF_YEAR for y in meta_years(meta))
        hit = front_matter_hit(txt_path, early) if txt_path else None
        if hit:
            return "public", False, (
                "license field says public-domain but text front matter contains "
                "%r: needs human review" % hit)
        return "public", True, "license public-domain, tripwires clear"
    if lic.startswith(PRIVATE_OK_PREFIXES):
        if mode == "private":
            return "private", True, "in-copyright: private build only, pending written permission"
        return "private", False, "in-copyright: private build only, pending written permission"
    return "other", False, "license %r is not on the allowlist" % lic


def scan(source_dir, mode="public"):
    """Pair every .txt with its .meta.yaml in both directions."""
    txts = {os.path.basename(p)[:-4]: p for p in glob.glob(os.path.join(source_dir, "*.txt"))}
    metas = {os.path.basename(p)[:-10]: p for p in glob.glob(os.path.join(source_dir, "*.meta.yaml"))}
    items = []
    for slug in sorted(set(txts) | set(metas)):
        txt, mpath = txts.get(slug), metas.get(slug)
        entry = {"slug": slug, "txt": bool(txt), "meta": bool(mpath)}
        if not mpath:
            entry.update(tier="unknown", included=False, reason="no metadata file")
            items.append(entry)
            continue
        with open(mpath, encoding="utf-8", errors="replace") as fh:
            meta = parse_flat(fh.read())
        meta = _with_tags(meta, mpath)
        entry.update(
            license=meta.get("license", ""),
            title=meta.get("title", ""),
            author=meta.get("author", ""),
            publisher=meta.get("publisher", ""),
            year=(meta_years(meta) or [None])[0],
        )
        if not txt:
            entry.update(tier="unknown", included=False, reason="no text file")
            items.append(entry)
            continue
        tier, ok, reason = classify(slug, meta, txt, mode)
        entry.update(tier=tier, included=ok, reason=reason)
        items.append(entry)
    return items


def _with_tags(meta, mpath):
    """parse_flat keeps inline lists; `tags: [a, b]` already parses to a list."""
    if isinstance(meta.get("tags"), str):
        meta["tags"] = [meta["tags"]]
    return meta


def category_of(reason):
    """Coarse, slug-free reason class for the public manifest."""
    if "private-circulation" in reason:
        return "never admitted (private circulation)"
    if reason.startswith("in-copyright"):
        return "in copyright (private build only, pending permission)"
    if reason.startswith("out of scope"):
        return "out of scope"
    if "needs human review" in reason:
        return "public-domain label contradicted by metadata or text"
    if reason.startswith("no metadata") or reason.startswith("no text"):
        return "unpaired file"
    return "license not on the allowlist"


PUBLIC_FIELDS = ("slug", "title", "author", "publisher", "year", "license")


def write_manifest(items, out_dir, mode, bundled=(), live=None):
    """live: slugs shown on the site. None means every bundled volume is live
    (the old behaviour); otherwise only the listed slugs carry live=true."""
    os.makedirs(out_dir, exist_ok=True)
    included = []
    for it in items:
        if it["included"]:
            row = {k: it.get(k) for k in PUBLIC_FIELDS}
            row["bundled"] = it["slug"] in bundled  # passages committed in data/passages
            row["live"] = row["bundled"] if live is None else it["slug"] in live
            if it["slug"] in TEXT_SOURCES:
                row["text_source"] = TEXT_SOURCES[it["slug"]]
            included.append(row)
    excluded = [it for it in items if not it["included"]]
    by_reason = {}
    for it in excluded:
        key = category_of(it["reason"])
        by_reason[key] = by_reason.get(key, 0) + 1
    manifest = {
        "mode": mode,
        "included_count": len(included),
        "excluded_count": len(excluded),
        "excluded_by_reason": by_reason,
        "included": included,
    }
    old = os.path.join(out_dir, "manifest.json")
    if os.path.exists(old):
        # the exclusion summary is written by fsearch.split; keep it across gate runs
        with open(old, encoding="utf-8") as fh:
            prev = json.load(fh).get("excluded_authors")
        if prev is not None:
            manifest["excluded_authors"] = prev
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
    return manifest, excluded


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser(description="Rights gate")
    ap.add_argument("--source", required=True, help="directory with *.txt and *.meta.yaml")
    ap.add_argument("--mode", choices=["public", "private"], default="public")
    ap.add_argument("--root", default=ROOT)
    args = ap.parse_args(argv)
    items = scan(args.source, args.mode)
    out = os.path.join(args.root, "data" if args.mode == "public" else "data-private")
    from .profiles import LIVE, PROFILES
    manifest, excluded = write_manifest(items, out, args.mode, set(PROFILES), LIVE)
    # the excluded list never goes into the public tree
    priv = os.path.join(args.root, "data-private")
    os.makedirs(priv, exist_ok=True)
    with open(os.path.join(priv, "excluded-%s.json" % args.mode), "w", encoding="utf-8") as fh:
        json.dump(excluded, fh, ensure_ascii=False, indent=2)
    print("mode=%s included=%d excluded=%d" % (args.mode, manifest["included_count"], manifest["excluded_count"]))
    for it in excluded:
        print("  EXCLUDED %-55s [%s] %s" % (it["slug"], it.get("license", ""), it["reason"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
