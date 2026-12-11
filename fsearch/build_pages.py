"""Generate one static page per topic: passages side by side by author."""
import argparse
import html
import json
import os
import sys

from . import NAME, ROOT, utf8_stdout

PER_AUTHOR = 8
EXCERPT = 700


def page(name, topic, columns, count):
    esc = html.escape
    out = ['<!doctype html><html lang="en"><head><meta charset="utf-8">',
           '<meta name="viewport" content="width=device-width, initial-scale=1">',
           "<title>%s - %s</title>" % (esc(topic["name"]), esc(name)),
           '<link rel="stylesheet" href="../style.css"></head><body><header>',
           '<p><a href="../index.html">%s</a> / topics</p>' % esc(name),
           "<h1>%s</h1>" % esc(topic["name"]),
           '<p class="tagline">%s</p>' % esc(topic["definition"]),
           '<p class="hint">%d tagged passages in total. Showing up to %d per author, strongest tag evidence first. '
           'Tags come from an offline rule-based pass and are a starting point, not a verdict. '
           '<a href="../index.html#topic=%s">Search within this topic</a>.</p></header><main>'
           % (count, PER_AUTHOR, esc(topic["id"])),
           '<div class="cols">']
    for author, items in columns:
        out.append('<section class="col"><h2>%s</h2>' % esc(author))
        if not items:
            out.append('<p class="meta">No tagged passages in the current corpus.</p>')
        for cite, text in items:
            ex = text if len(text) <= EXCERPT else text[:EXCERPT].rsplit(" ", 1)[0] + " ..."
            out.append('<div class="hit"><div class="cite">%s</div><p class="snippet">%s</p></div>'
                       % (esc(cite), esc(ex)))
        out.append("</section>")
    out.append("</div></main><footer><p>Public-domain translations. A finding aid, not a doctrinal authority.</p></footer></body></html>")
    return "".join(out)


def build(data_dir, out_dir):
    with open(os.path.join(data_dir, "index.json"), encoding="utf-8") as fh:
        idx = json.load(fh)
    with open(os.path.join(data_dir, "passages.json"), encoding="utf-8") as fh:
        store = json.load(fh)
    os.makedirs(out_dir, exist_ok=True)
    written = 0
    for topic in idx["topics"]:
        ids = idx["topic_passages"].get(topic["id"], [])
        if not ids:
            continue
        columns = []
        for ai, author in enumerate(idx["authors"]):
            items = [(store["citation"][n], store["text"][n]) for n in ids if store["author"][n] == ai]
            columns.append((author, items[:PER_AUTHOR]))
        with open(os.path.join(out_dir, topic["id"] + ".html"), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(page(idx["name"], topic, columns, len(ids)))
        written += 1
    return written


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(ROOT, "site", "data"))
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "topics"))
    args = ap.parse_args(argv)
    print("wrote %d topic pages to %s" % (build(args.data, args.out), args.out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
