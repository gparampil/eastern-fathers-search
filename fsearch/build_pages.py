"""Generate one static page per topic: passages side by side by author."""
import argparse
import html
import json
import os
import sys
from urllib.parse import quote

from . import NAME, REPO_URL, ROOT, SITE_URL, miniyaml, utf8_stdout
from . import quarantine
from .chunk import corpus_passages
from .index import read_chunks, read_site

PER_AUTHOR = 8
MANY_AUTHORS = 6    # more authors than this on a topic page: order them by their best-scoring passage, not by count
EXCERPT = 420        # characters of a passage shown before "Read full passage"
SHORT = 240          # passages at most this long need no expand button
MANIFEST = os.path.join(ROOT, "data", "manifest.json")
EXCLUDED_AUTHORS = os.path.join(ROOT, "data", "excluded-authors.yaml")
NAV = (("Search", ""), ("Topics", "topics/"), ("Sources", "sources"), ("About &amp; privacy", "privacy"))
# Translator or editor where NOTICE (or the approved mockup) records one; everything else shows a dash.
TRANSLATORS = {
    "npnf1-09-chrysostom-priesthood": "Ed. Philip Schaff",
    "npnf2-08-basil": "Eds. Philip Schaff and Henry Wace",
    "npnf2-13-ephrem-aphrahat": "J. B. Morris, A. E. Johnston, J. T. S. Stopford (Ephrem); J. Gwynn (Aphrahat). Eds. Schaff and Wace",
    "cyril-alexandria-commentary-john-vol1-pusey": "Pusey",
    "cyril-alexandria-commentary-john-vol2-pusey": "Thomas Randell (tr.); P. E. Pusey (ed.)",  # LFC 48, 1885: Randell translated; Pusey edited the Greek and his name stayed on the series
    "cyril-alexandria-commentary-luke-payne-smith-vol1": "Payne Smith",
    "cyril-alexandria-commentary-luke-payne-smith-vol2": "Payne Smith",
    "eusebius-proof-of-the-gospel-ferrar-vol1": "Ferrar",
    "eusebius-proof-of-the-gospel-ferrar-vol2": "Ferrar",
    "isaac-of-nineveh-mystic-treatises-wensinck": "Wensinck",
    "narsai-liturgical-homilies-connolly": "Connolly",
}
# Public wording for each reason class in data/manifest.json. Unknown classes are shown as written.
REASON_ROWS = (
    (("license not on the allowlist",), "Licence not on the allowlist (for example a modern translation or an unclear licence)"),
    (("in copyright (private build only, pending permission)",), "In copyright, including church copyright: held privately, pending written permission"),
    (("never admitted (private circulation)",), "Circulated privately: never admitted"),
    (("public-domain label contradicted by metadata or text",), "Marked public domain, but the metadata or the text says otherwise"),
    (("out of scope", "unpaired file"), "Out of scope, or a file without its pair (technical)"),
)
# Volumes that are in the manifest but held back from both lists while their rights are checked.
UNDER_REVIEW = ("john-of-damascus-orthodox-faith",)


PROPER_FIRST_WORDS = {"Eucharist", "Trinity", "Israel", "Persia"}
# Topic names that read badly mid-sentence as written.
PHRASE_OVERRIDES = {
    "Person and work of Christ": "the person and work of Christ",
    "Eucharist and the Holy Mysteries": "the Eucharist and the Holy Mysteries",
    "Incarnation": "the Incarnation",
    "Trinity": "the Trinity",
    "Resurrection of the dead": "the resurrection of the dead",
    "Priesthood and pastoral office": "the priesthood and pastoral office",
    "Bridegroom and the Church as bride": "Christ the Bridegroom and the Church as bride",
    "Scripture and its interpretation": "Scripture and its interpretation",
    "Love of God and neighbour": "the love of God and neighbour",
}
DESCRIPTION_MAX = 155
DESCRIPTION_TIERS = (
    "What the Eastern Fathers wrote about {phrase}, passage by passage with citations. {definition}",
    "Passages from the Eastern Fathers on {phrase}, with citations. {definition}",
    "The Eastern Fathers on {phrase}, with citations. {definition}",
    "Passages from the Eastern Fathers, with citations. {definition}",
)
PREVIEW_IMAGE = "img/link-preview-1200x630.jpg"
PREVIEW_ALT = "Eastern Fathers Search, beside a leaf of the Epistle to the Hebrews from a Byzantine manuscript of 1101"


def topic_phrase(topic_name):
    """'Fasting' -> 'fasting'; 'The Church' -> 'the Church'; proper names keep their capital."""
    if topic_name in PHRASE_OVERRIDES:
        return PHRASE_OVERRIDES[topic_name]
    first = topic_name.split(" ", 1)[0].strip(",;:")
    if first in PROPER_FIRST_WORDS:
        return topic_name
    return topic_name[:1].lower() + topic_name[1:]


def page_title(name, topic):
    return "What the Eastern Fathers say about %s | %s" % (topic_phrase(topic["name"]), name)


def page_description(topic):
    """The first wording that fits in DESCRIPTION_MAX characters. Never cut: an over-long definition fails the build."""
    definition = topic["definition"].strip()
    if not definition.endswith("."):
        definition += "."
    for tier in DESCRIPTION_TIERS:
        text = tier.format(phrase=topic_phrase(topic["name"]), definition=definition)
        if len(text) <= DESCRIPTION_MAX:
            return text
    raise ValueError("definition of topic %r is too long for a %d-character description" % (topic["name"], DESCRIPTION_MAX))


def json_ld(data):
    """One JSON-LD block. "<" is escaped so no text in it can close the script element."""
    return '<script type="application/ld+json">%s</script>' % json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")


def breadcrumbs(*crumbs):
    """BreadcrumbList from (name, absolute URL) pairs, Home first."""
    return {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i, "name": label, "item": url} for i, (label, url) in enumerate(crumbs, 1)]}


def collection_page(site_name, title, desc, url):
    return {"@type": "CollectionPage", "name": title, "description": desc, "url": url, "inLanguage": "en",
            "isPartOf": {"@type": "WebSite", "name": site_name, "url": SITE_URL}}


def cite_parts(citation, work):
    """('Chrysostom, On the Priesthood, Book 1, sec 1', 'On the Priesthood') -> ('On the Priesthood', 'Book 1, sec 1')."""
    mid = citation.find(", %s, " % work) if work else -1
    if mid != -1:
        return work, citation[mid + len(work) + 4:]
    if work and citation.endswith(", " + work):
        return work, ""
    return "", citation


def head(name, title, desc, canonical, prefix, og_type="website", noindex=False, body_attrs="", jsonld=()):
    """Everything up to and including <main>: head, skip link, header and nav. prefix is the path back to the site root.
    jsonld: Python objects, one JSON-LD block each."""
    esc = html.escape
    out = ['<!doctype html><html lang="en"><head><meta charset="utf-8">',
           '<meta name="viewport" content="width=device-width, initial-scale=1">',
           '<meta name="color-scheme" content="light dark">',
           "<title>%s</title>" % esc(title),
           '<meta name="description" content="%s">' % esc(desc, quote=True),
           '<link rel="canonical" href="%s">' % esc(canonical, quote=True),
           '<meta property="og:type" content="%s"><meta property="og:site_name" content="%s">' % (og_type, esc(name, quote=True)),
           '<meta property="og:title" content="%s"><meta property="og:description" content="%s">'
           '<meta property="og:url" content="%s">' % (esc(title, quote=True), esc(desc, quote=True), esc(canonical, quote=True)),
           '<meta property="og:image" content="%s"><meta property="og:image:width" content="1200">'
           '<meta property="og:image:height" content="630"><meta property="og:image:alt" content="%s">'
           '<meta name="twitter:card" content="summary_large_image">' % (esc(SITE_URL + PREVIEW_IMAGE, quote=True), esc(PREVIEW_ALT, quote=True)),
           '<link rel="icon" href="%sfavicon.ico" sizes="48x48"><link rel="icon" href="%sfavicon.svg" type="image/svg+xml">'
           '<link rel="apple-touch-icon" href="%sapple-touch-icon.png">' % (prefix, prefix, prefix),
           "".join(json_ld(d) for d in jsonld),
           '<script src="%stheme-init.js"></script>' % prefix,
           '<link rel="preload" href="%sfonts/eb-garamond-latin.woff2" as="font" type="font/woff2" crossorigin>'
           '<link rel="stylesheet" href="%sstyle.css"><script src="%stheme.js" defer></script></head><body%s>' % (prefix, prefix, prefix, body_attrs)]
    return "".join(out)


def header(name, prefix, current):
    """Skip link and site header. current is the nav label to mark aria-current, or None."""
    links = "".join('<a href="%s%s"%s>%s</a>' % (prefix, href, ' aria-current="page"' if label == current else "", label)
                    for label, href in NAV)
    return ('<a class="skip" href="#main">Skip to content</a>'
            '<header class="site-head"><div class="in"><a class="brand" href="%s">%s</a>'
            '<button type="button" class="theme-btn" data-theme-btn></button>'
            '<nav aria-label="Main">%s</nav></div></header><main id="main">' % (prefix or "./", html.escape(name), links))


FOOTER_NOTE = ("Passages are from public-domain English translations (see Sources). Topic filing and meaning search are automated "
               "and can be wrong; this is a finding aid, not a doctrinal authority. Code and passage data: MIT licence. "
               'Copyright or privacy concern? Email George P at <a href="mailto:gparampil@hotmail.com">gparampil@hotmail.com</a>; '
               "texts are removed promptly when a concern is upheld.")


def request_form(suffix, label, prefix=""):
    """One request form for the Sources page; request.js wires it (source "box"). The ids carry the suffix so labels match."""
    return ('<form class="request" data-request-form><label for="request-text-%s">%s</label>'
            '<input id="request-text-%s" data-request-text type="text" maxlength="120" autocomplete="off" placeholder="A Father, a text or a topic">'
            '<button class="btn quiet" type="submit">Send request</button><span class="request-status" data-request-status role="status"></span></form>'
            '<p class="privacy-hint">Requests are kept without your name. Please leave out personal details. <a href="%sprivacy">About &amp; privacy</a></p>'
            % (suffix, label, suffix, prefix))


def footer_markup(prefix):
    """The one footer, shared by every page. Hand-written pages copy it with their own prefix (a test keeps them equal)."""
    return ('<footer class="site-foot"><div class="in"><p>%s</p>\n<p><a href="%ssources">Sources</a> &middot; '
            '<a href="%sprivacy">About &amp; privacy</a> &middot; <a href="%s">Source code on GitHub</a></p></div></footer>'
            % (FOOTER_NOTE, prefix, prefix, REPO_URL))


def footer(prefix, scripts=""):
    return "</main>" + footer_markup(prefix) + scripts + "</body></html>"


def excerpt_of(text):
    return text if len(text) <= EXCERPT else text[:EXCERPT].rsplit(" ", 1)[0] + " …"


def card(author, work_cite, texts, uid, pid=None, dropcap=False):
    """One passage card (one chunk): citation line, excerpt of the first text, optional full text with each paragraph
    of the chunk as its own <p>, actions. texts: the passage texts of the chunk, in order."""
    esc = html.escape
    work, loc = cite_parts(*work_cite)
    cite = "<b>%s</b>" % esc(author)
    if work:
        cite += ' <span class="sep">%s</span>' % esc(work)
    if loc:
        cite += ' <span class="sep">%s</span>' % esc(loc)
    out = ['<article class="card"><p class="cite">%s</p>' % cite]
    expandable = len(texts) > 1 or len(texts[0]) > SHORT
    ex = excerpt_of(texts[0])
    first = ex.lstrip()[:1]
    out.append('<p class="excerpt%s">%s</p>' % (" dropcap" if dropcap and first.isalpha() else "", esc(ex)))
    if expandable:
        out.append('<div class="fulltext" id="%s" hidden>%s</div>' % (uid, "".join("<p>%s</p>" % esc(t) for t in texts)))
    out.append('<div class="actions">')
    if expandable:
        out.append('<button class="linkbtn" type="button" data-expand%s aria-expanded="false" aria-controls="%s">'
                   '<span class="lbl">Read full passage</span><span class="chev" aria-hidden="true">&#9662;</span></button>'
                   % (' data-pid="%s"' % esc(pid, quote=True) if pid else "", uid))
    out.append('<button class="linkbtn" type="button" data-copy="%s" aria-live="polite">Copy citation</button>' % esc(work_cite[0], quote=True))
    out.append("</div></article>")
    return "".join(out)


HOW_FILED = "Passages filed under this topic by meaning (automated; a starting point, not a verdict)."
NONE_FILED = "No passages filed yet."


def how_filed(count):
    """The one muted line on how the passages were filed. The site files by meaning only."""
    return HOW_FILED if count else NONE_FILED


def order_groups(columns):
    """columns: (author, items, total, best rank) per author, empty ones dropped. Up to MANY_AUTHORS authors: most
    passages first (ties keep author order). More: by best-scoring passage first, so the strongest authors lead and the
    long tail does not push them down the page."""
    groups = [c for c in columns if c[2]]
    if len(groups) > MANY_AUTHORS:
        return sorted(groups, key=lambda c: c[3])
    return sorted(groups, key=lambda c: -c[2])


def page(name, topic, columns, count):
    """columns: (author, shown_items, total_for_author, best_rank) per author; an item is (citation, texts, work, passage id)."""
    esc = html.escape
    title = page_title(name, topic)
    desc = page_description(topic)
    url = SITE_URL + "topics/" + topic["id"]
    prefix = "../"
    groups = order_groups(columns)
    heading = "What the Eastern Fathers say about %s" % topic_phrase(topic["name"])
    about = collection_page(name, heading, desc, url)
    about["about"] = {"@type": "Thing", "name": topic["name"]}
    graph = {"@context": "https://schema.org", "@graph": [
        breadcrumbs(("Home", SITE_URL), ("Topics", SITE_URL + "topics/"), (topic["name"], url)), about]}
    out = [head(name, title, desc, url, prefix, "article", body_attrs=' data-topic="%s"' % esc(topic["id"], quote=True), jsonld=(graph,)),
           header(name, prefix, "Topics"),
           '<div class="topic-head"><p class="small sans muted"><a href="./">All topics</a> / %s</p>' % esc(topic["name"]),
           "<h1>%s</h1>" % esc(heading),
           '<p class="def">%s</p>' % esc(topic["definition"]),
           '<p class="how">%s%s <a href="../?topic=%s">Search within this topic</a>.</p>'
           % (esc(how_filed(count)), (" Showing up to %d per author, closest in meaning first." % PER_AUTHOR) if count else "",
              esc(topic["id"], quote=True))]
    out.append('<ul class="jump" aria-label="Jump to author">%s</ul></div>'
               % "".join('<li><a href="#g%d">%s (%d)</a></li>' % (i, esc(g[0]), g[2]) for i, g in enumerate(groups)))
    uid = 0
    for gi, (author, items, total, _) in enumerate(groups):
        out.append('<section class="author-group" aria-labelledby="g%d"><h2 id="g%d">%s <span class="ct">%d %s</span></h2><div class="cards">'
                   % (gi, gi, esc(author), total, "passage" if total == 1 else "passages"))
        for ii, (cite, texts, work, pid) in enumerate(items):
            uid += 1
            out.append(card(author, (cite, work), texts, "f%d" % uid, pid, dropcap=(ii == 0)))
        out.append("</div>")
        if total > len(items):
            out.append('<p class="more"><a href="../?topic=%s&amp;author=%s">Show the other %d passages by %s</a></p>'
                       % (esc(topic["id"], quote=True), esc(quote(author), quote=True), total - len(items), esc(author)))
        out.append("</section>")
    out.append(footer(prefix, '<script src="../config.js"></script><script src="../analytics.js"></script>'
                              '<script src="../topic.js"></script>'))
    return "".join(out)


def build(data_dir, out_dir):
    """One page per topic from site.json and the shards in data_dir (read only as far as the topics need)."""
    site = read_site(data_dir)
    numbers = sorted({n for ids in site["topic_passages"].values() for n in ids})
    recs = read_chunks(data_dir, site, numbers)
    os.makedirs(out_dir, exist_ok=True)
    written = 0
    for topic in site["topics"]:
        ids = site["topic_passages"][topic["id"]]
        columns = []
        for ai, author in enumerate(site["authors"]):
            ranked = [(rank, recs[n]) for rank, n in enumerate(ids) if recs[n]["author"] == ai]
            items = [(r["citation"], r["text"], r["work"], r["id"]) for _, r in ranked]
            columns.append((author, items[:PER_AUTHOR], len(items), ranked[0][0] if ranked else 0))
        with open(os.path.join(out_dir, topic["id"] + ".html"), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(page(site["name"], topic, columns, len(ids)))
        written += 1
    return written


def topics_index_page(name, topics):
    """All topics, alphabetical, each with its name and definition (no passage count on display; the site's count
    still decides which topics are listed, see fsearch.semantic chunk tags). topics: records with the site's count.
    A topic with no passages is listed with a note."""
    esc = html.escape
    shown = sorted(topics, key=lambda t: t["name"].lower())
    title = "All topics | %s" % name
    desc = "%d topics across the Eastern Fathers, each with its passages side by side by author and a citation for every one." % len(shown)
    rows = "".join('<li><a href="../topics/%s"><span class="t-name">%s</span><span class="t-def">%s</span>%s</a></li>'
                   % (esc(t["id"], quote=True), esc(t["name"]), esc(t["definition"]),
                      '' if t["count"] else '<span class="t-def">%s</span>' % NONE_FILED.rstrip(".")) for t in shown)
    url = SITE_URL + "topics/"
    graph = {"@context": "https://schema.org", "@graph": [
        breadcrumbs(("Home", SITE_URL), ("Topics", url)), collection_page(name, "Topics", desc, url)]}
    return "".join([head(name, title, desc, url, "../", jsonld=(graph,)), header(name, "../", "Topics"),
                    '<div class="measure"><h1>Topics</h1><p class="lede">%d topics. Each page sets out the passages filed under it, '
                    'side by side by author.</p></div>' % len(shown),
                    '<ul class="topic-grid">%s</ul>' % rows,
                    footer("../", '<script src="../config.js"></script><script src="../analytics.js"></script>')])


def build_topics_index(data_dir, out_dir):
    site = read_site(data_dir)
    os.makedirs(out_dir, exist_ok=True)
    topics = site["topics"]
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(topics_index_page(site["name"], topics))
    return sum(1 for t in topics if t["count"])


QUARANTINE_NOTE = ('<br><span class="small sans muted">Some passages are hidden because the scanned text is garbled; '
                   'a clean transcription is being prepared.</span>')


def volume_stats(passages):
    """{slug: (passage count, [authors in order of appearance])} from the committed passages."""
    out = {}
    for p in passages:
        n, authors = out.setdefault(p["source"], [0, []])
        out[p["source"]][0] = n + 1
        if p["author"] not in authors:
            authors.append(p["author"])
    return {k: (v[0], v[1]) for k, v in out.items()}


def live_volumes(volumes, manifest):
    """Per live manifest volume: (record, passage count, author names). volumes: {slug: (count, authors)}."""
    return [(rec, volumes.get(rec["slug"], (0, []))[0], volumes.get(rec["slug"], (0, []))[1])
            for rec in manifest["included"] if rec.get("live")]


def clean_authors(text):
    return text.split(" — ", 1)[1] if text.startswith("Multiple") and " — " in text else text


def year_span(live):
    years = [r["year"] for r, _, _ in live if r.get("year")]
    return (min(years), max(years)) if years else (None, None)


def sources_page(name, volumes, manifest, latin):
    """volumes: {slug: (passage count, authors)}; latin: records from data/excluded-authors.yaml."""
    esc = html.escape
    live = live_volumes(volumes, manifest)
    review = [r for r in manifest["included"] if r["slug"] in UNDER_REVIEW]
    soon = [r for r in manifest["included"] if not r.get("live") and r["slug"] not in UNDER_REVIEW]
    latin_slugs = {v for rec in latin for v in rec.get("volumes", [])}
    total_passages = sum(c for _, c, _ in live)
    first_year, last_year = year_span(live)
    head_row = ('<thead><tr><th scope="col">Volume</th><th scope="col">Author(s)</th><th scope="col">Translator / editor</th>'
                '<th scope="col">Year</th><th scope="col" class="n">Passages</th><th scope="col">Status</th></tr></thead>')

    try:
        record = quarantine.load()  # the note is only for hidden text, not for the empty chunks
        hidden_volumes = set(quarantine.VOLUMES) if len(record["chunks"]) > record.get("empty", 0) else set()
    except (OSError, ValueError, KeyError):
        hidden_volumes = set()

    def row(rec, count, authors, status):
        mark = ""
        if rec["slug"] in latin_slugs:
            mark = ' <sup><a href="#latin" aria-label="Note on Latin West writers">&dagger;</a></sup>'
        return ("<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td class=\"n\">%s</td><td>%s%s</td></tr>" % (
            esc(rec["title"]) + (QUARANTINE_NOTE if rec["slug"] in hidden_volumes else ""), esc("; ".join(authors) if authors else clean_authors(rec["author"])),
            esc(TRANSLATORS.get(rec["slug"], "—")), esc(str(rec.get("year") or "n.d.")),
            "{:,}".format(count) if count else "—", status, mark))

    ok = '<span class="pill ok">Searchable</span>'
    later = '<span class="pill soon">Cleared, not yet searchable</span>'
    span = ("The searchable volumes were published between %d and %d. " % (first_year, last_year)) if first_year else ""
    out = [head(name, "Sources | %s" % name,
                "Which public-domain translations Eastern Fathers Search draws on, and which are left out and why.",
                SITE_URL + "sources", ""), header(name, "", "Sources"),
           '<h1>Sources</h1><div class="measure"><p class="lede">Every passage comes from an English translation that is in the public domain. '
           'If a text is not clearly free to use, it is not here.</p><h2>The rule</h2>'
           '<p>A volume is admitted only if its translation was published before 1931, which puts it in the public domain in the '
           'United States by its date of publication, and the edition passes a rights '
           'check against its own metadata and text. The split into passages, the citations and the topic tags are new work under the MIT licence. '
           'Editors&rsquo; introductions, prefaces and notes are not indexed; only the translators&rsquo; text is.</p>'
           '<p>Nothing is added because it would be useful. Modern translations, church publications under copyright and privately circulated '
           'texts stay out until their holders give written permission.</p>'
           '<h3>Outside the United States</h3>'
           '<p>%sThe 20th-century translators checked so far (W. J. Ferrar, d. 1945; '
           'A. J. Wensinck, d. 1939; R. H. Connolly, d. 1948) died more than 70 years ago, so their work is also out of copyright under '
           'life-plus-70 rules (UK, EU) and India&rsquo;s life-plus-60 rule. If a text here is still protected where you live, email George P at '
           '<a href="mailto:gparampil@hotmail.com">gparampil@hotmail.com</a> and it will be removed.</p>'
           '<h3>Credits</h3><p class="small">The type is EB Garamond, self-hosted under the SIL Open Font License (licence in <a href="fonts/OFL.txt">fonts/OFL.txt</a>). Home page and link preview image: Leaf from the Epistle to the Hebrews, Byzantine, 1101, scribe Joannes Koulix. <a href="https://www.metmuseum.org/art/collection/search/466196">The Metropolitan Museum of Art</a>, 1991.232.15, Open Access (CC0).</p></div>' % esc(span),
           '<h2>Volumes</h2><p class="muted sans small">%d %s searchable (%s passages).%s</p>'
           % (len(live), "volume is" if len(live) == 1 else "volumes are", "{:,}".format(total_passages),
              (" %d more %s cleared the rights check and %s not yet searchable." % (len(soon), "has" if len(soon) == 1 else "have", "is" if len(soon) == 1 else "are")) if soon else ""),
           '<div class="table-wrap"><table class="sources-table"><caption>Searchable</caption>%s<tbody>%s</tbody></table></div>'
           % (head_row, "".join(row(r, c, a, ok) for r, c, a in live))]
    if soon:
        out.append('<div class="spacer"></div><div class="table-wrap"><table class="sources-table"><caption>Cleared, not yet searchable</caption>%s<tbody>%s</tbody></table></div>'
                   % (head_row, "".join(row(r, 0, [], later) for r in soon)))
    notes = ["Translator and editor details are shown where NOTICE records them; a dash means they are still to be filled in."]
    if latin_slugs & {r["slug"] for r, _, _ in live}:
        notes.insert(0, "&dagger; This volume includes Latin West writers (listed below). Their passages are dropped when the volume is "
                        "indexed, so only its Eastern authors are searchable.")
    out.append('<p class="small sans muted" id="latin-note">%s</p>' % " ".join(notes))
    out.append('<h2>Excluded</h2><div class="measure"><p>%d candidate volumes failed the rights check. They are listed by reason only; '
               'none is part of this site or of its source repository.%s</p></div>'
               % (manifest["excluded_count"], " One more is under rights review." if review else ""))
    reasons = manifest.get("excluded_by_reason", {})
    rows, seen = [], set()
    for keys, label in REASON_ROWS:
        n = sum(reasons.get(k, 0) for k in keys)
        seen.update(keys)
        if n:
            rows.append((label, n))
    rows += [(k, v) for k, v in reasons.items() if k not in seen and v]
    body = "".join('<tr><td>%s</td><td class="n">%d</td></tr>' % (esc(l), n) for l, n in rows)
    if review:
        body += '<tr><td>Rights under review: not searchable and not queued until the check is finished (%s)</td><td class="n">%d</td></tr>' % (
            esc("; ".join("%s, %s" % (r["title"], clean_authors(r["author"])) for r in review)), len(review))
    out.append('<div class="table-wrap"><table><caption class="sr">Excluded volumes by reason</caption>'
               '<thead><tr><th scope="col">Reason</th><th scope="col" class="n">Volumes</th></tr></thead><tbody>%s</tbody></table></div>' % body)
    names = sorted({r["author"] for r in latin}, key=str.lower)
    out.append('<div class="measure" id="latin"><h3 class="latin-h">Latin West writers</h3>'
               '<p>Writers of the Latin West are outside the scope of this site. That is an editorial choice made by the site&rsquo;s owner, '
               'not a rights ruling.%s</p>' % (" The writers left out are: %s." % esc("; ".join(names)) if names else ""))
    out.append('<p class="small sans muted">Know of a free translation we should check? <a href="#suggest">Suggest it</a>.</p></div>')
    out.append('<div class="measure"><h2 id="suggest">Suggest a source</h2>'
               '<p>Know of a public-domain translation of an Eastern Father that isn&rsquo;t here, or a topic we should add? Tell us.</p>%s</div>'
               % request_form("sources", "What should we look for?"))
    out.append(footer("", '<script src="config.js"></script><script src="analytics.js"></script><script src="request.js"></script>'))
    return "".join(out)


def build_sources(data_dir, site_dir, manifest_path=MANIFEST, excluded_path=EXCLUDED_AUTHORS, passages_dir=None):
    site = read_site(data_dir)
    with open(manifest_path, encoding="utf-8") as fh:
        manifest = json.load(fh)
    with open(excluded_path, encoding="utf-8") as fh:
        latin = miniyaml.parse_records(fh.read())
    volumes = volume_stats(corpus_passages(passages_dir))
    with open(os.path.join(site_dir, "sources.html"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(sources_page(site["name"], volumes, manifest, latin))


def write_sitemap_and_robots(topics_dir, site_dir):
    """sitemap.xml (home, topics index, sources, privacy and one URL per generated topic page) and robots.txt, into site_dir."""
    urls = [SITE_URL, SITE_URL + "topics/", SITE_URL + "sources", SITE_URL + "privacy"]
    urls += [SITE_URL + "topics/" + f[:-5] for f in sorted(os.listdir(topics_dir)) if f.endswith(".html") and f != "index.html"]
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
    print("wrote topics index (%d topics) to %s" % (build_topics_index(args.data, args.out), args.out))
    build_sources(args.data, site_dir)
    print("wrote sources.html to %s" % site_dir)
    print("wrote sitemap.xml (%d urls) and robots.txt to %s" % (write_sitemap_and_robots(args.out, site_dir), site_dir))
    return 0


if __name__ == "__main__":
    sys.exit(main())
