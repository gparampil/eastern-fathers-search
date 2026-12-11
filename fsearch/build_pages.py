"""Generate one static page per topic: passages side by side by author."""
import argparse
import html
import json
import os
import sys

from . import NAME, ROOT, SITE_URL, utf8_stdout

PER_AUTHOR = 8
SOURCE_LABEL = {"k": "topic tag: keywords", "s": "topic tag: by meaning", "ks": "topic tag: keywords and meaning"}
EXCERPT = 700


PROPER_FIRST_WORDS = {"Eucharist", "Trinity", "Israel", "Persia"}


def topic_phrase(topic_name):
    """'Fasting' -> 'fasting'; 'The Church' -> 'the Church'; proper names keep their capital."""
    first = topic_name.split(" ", 1)[0].strip(",;:")
    if first in PROPER_FIRST_WORDS:
        return topic_name
    return topic_name[:1].lower() + topic_name[1:]


def page_title(name, topic):
    return "What the Eastern Fathers say about %s | %s" % (topic_phrase(topic["name"]), name)


def page_description(topic, limit=170):
    text = "Passages on %s from the Eastern Fathers, side by side by author, each with its citation. %s" % (
        topic_phrase(topic["name"]), topic["definition"])
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:.") + "..."
    return text


def page(name, topic, columns, count):
    esc = html.escape
    title = page_title(name, topic)
    desc = page_description(topic)
    url = SITE_URL + "topics/" + topic["id"]
    out = ['<!doctype html><html lang="en"><head><meta charset="utf-8">',
           '<meta name="viewport" content="width=device-width, initial-scale=1">',
           "<title>%s</title>" % esc(title),
           '<meta name="description" content="%s">' % esc(desc, quote=True),
           '<link rel="canonical" href="%s">' % esc(url, quote=True),
           '<meta property="og:type" content="article"><meta property="og:site_name" content="%s">' % esc(name, quote=True),
           '<meta property="og:title" content="%s"><meta property="og:description" content="%s">'
           '<meta property="og:url" content="%s">' % (esc(title, quote=True), esc(desc, quote=True), esc(url, quote=True)),
           '<link rel="stylesheet" href="../style.css"></head><body><header>',
           '<p><a href="../">%s</a> / topics</p>' % esc(name),
           "<h1>%s</h1>" % esc(topic["name"]),
           '<p class="tagline">%s</p>' % esc(topic["definition"]),
           '<p class="hint">%d tagged passages in total. Showing up to %d per author, strongest tag evidence first. '
           'Each passage says how it was tagged: by keyword cues, by meaning (a model compared the passage with the topic), or both. '
           'Tags are a starting point, not a verdict. '
           '<a href="../?topic=%s">Search within this topic</a>.</p></header><main>'
           % (count, PER_AUTHOR, esc(topic["id"])),
           '<div class="cols">']
    for author, items in columns:
        out.append('<section class="col"><h2>%s</h2>' % esc(author))
        if not items:
            out.append('<p class="meta">No tagged passages in the current corpus.</p>')
        for cite, text, src in items:
            ex = text if len(text) <= EXCERPT else text[:EXCERPT].rsplit(" ", 1)[0] + " ..."
            out.append('<div class="hit"><div class="cite">%s</div><div class="match">%s</div><p class="snippet">%s</p></div>'
                       % (esc(cite), esc(SOURCE_LABEL[src]), esc(ex)))
        out.append("</section>")
    out.append('</div></main><footer><p>Public-domain translations. A finding aid, not a doctrinal authority. '
               '<a href="../privacy">Privacy</a></p></footer>'
               '<script src="../config.js"></script><script src="../analytics.js"></script></body></html>')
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
        kw = set(idx.get("topic_keyword", {}).get(topic["id"], ids))
        sem = set(idx.get("topic_semantic", {}).get(topic["id"], []))
        if not ids:
            continue
        columns = []
        for ai, author in enumerate(idx["authors"]):
            items = [(store["citation"][n], store["text"][n], ("k" if n in kw else "") + ("s" if n in sem else ""))
                     for n in ids if store["author"][n] == ai]
            columns.append((author, items[:PER_AUTHOR]))
        with open(os.path.join(out_dir, topic["id"] + ".html"), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(page(idx["name"], topic, columns, len(ids)))
        written += 1
    return written


def write_sitemap_and_robots(topics_dir, site_dir):
    """sitemap.xml (home plus one URL per generated topic page) and robots.txt, into site_dir."""
    urls = [SITE_URL] + [SITE_URL + "topics/" + f[:-5] for f in sorted(os.listdir(topics_dir)) if f.endswith(".html")]
    urls.append(SITE_URL + "privacy")
    xml = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    xml += ["  <url><loc>%s</loc></url>" % html.escape(u) for u in urls]
    xml.append("</urlset>")
    with open(os.path.join(site_dir, "sitemap.xml"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(xml) + "\n")
    with open(os.path.join(site_dir, "robots.txt"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("User-agent: *\nAllow: /\nDisallow: /admin\n\nSitemap: %ssitemap.xml\n" % SITE_URL)
    return len(urls)


def main(argv=None):
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(ROOT, "site", "data"))
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "topics"))
    args = ap.parse_args(argv)
    print("wrote %d topic pages to %s" % (build(args.data, args.out), args.out))
    site_dir = os.path.dirname(os.path.abspath(args.out))
    print("wrote sitemap.xml (%d urls) and robots.txt to %s" % (write_sitemap_and_robots(args.out, site_dir), site_dir))
    return 0


if __name__ == "__main__":
    sys.exit(main())
