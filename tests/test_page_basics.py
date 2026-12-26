"""Page basics for search engines: titles, descriptions, canonicals, icons, the preview image, JSON-LD, sitemap, 404."""
import html.parser
import json
import os
import re
import struct
import unittest
import xml.etree.ElementTree as ET

from fsearch import NAME, ROOT, SITE_URL, build_pages

SITE = os.path.join(ROOT, "site")
BUILT = os.path.isdir(os.path.join(SITE, "topics"))
NOT_BUILT = "site/topics is not built (run `python run_all.py verify` first)"


class Page(html.parser.HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.titles, self.h1s, self.metas, self.links, self.jsonld, self.refs = [], [], {}, [], [], []
        self._in = None
        self._buf = []
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and (a.get("name") or a.get("property")):
            self.metas.setdefault(a.get("name") or a.get("property"), []).append(a.get("content") or "")
        if tag == "link":
            self.links.append(a)
        for key in ("href", "src", "action", "srcset"):
            if a.get(key) is not None:
                self.refs.append(a[key])
        if tag in ("title", "h1") or (tag == "script" and a.get("type") == "application/ld+json"):
            self._in, self._buf = tag, []

    def handle_data(self, data):
        if self._in:
            self._buf.append(data)

    def handle_endtag(self, tag):
        if tag != self._in:
            return
        text = "".join(self._buf)
        if tag == "title":
            self.titles.append(text)
        elif tag == "h1":
            self.h1s.append(text)
        else:
            self.jsonld.append(text)
        self._in = None

    def one(self, key):
        found = self.metas.get(key, [])
        return found[0] if len(found) == 1 else None

    def rel(self, rel):
        return [link for link in self.links if link.get("rel") == rel]


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def parse(path):
    return Page(read(path))


def jpeg_size(path):
    """(width, height) from the start-of-frame marker."""
    with open(path, "rb") as fh:
        data = fh.read()
    assert data[:2] == b"\xff\xd8", "not a JPEG"
    i = 2
    while i + 4 <= len(data):
        assert data[i] == 0xFF, "bad JPEG marker"
        marker = data[i + 1]
        if marker == 0xFF:
            i += 1
            continue
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack(">HH", data[i + 5:i + 9])
            return width, height
        i += 2 + struct.unpack(">H", data[i + 2:i + 4])[0]
    raise AssertionError("no start-of-frame marker")


def public_pages(with_built):
    """(file path, expected canonical URL) for every public page."""
    pages = [(os.path.join(SITE, "index.html"), SITE_URL), (os.path.join(SITE, "privacy.html"), SITE_URL + "privacy")]
    if with_built:
        pages.append((os.path.join(SITE, "sources.html"), SITE_URL + "sources"))
        topics = os.path.join(SITE, "topics")
        for name in sorted(os.listdir(topics)):
            if name.endswith(".html"):
                slug = "" if name == "index.html" else name[:-5]
                pages.append((os.path.join(topics, name), SITE_URL + "topics/" + slug))
    return pages


def urls_in(node):
    """Every "url" and "item" value in a JSON-LD structure."""
    if isinstance(node, dict):
        for key, value in node.items():
            if key in ("url", "item"):
                yield value
            yield from urls_in(value)
    elif isinstance(node, list):
        for value in node:
            yield from urls_in(value)


def nodes(data):
    return data.get("@graph", [data])


class PageChecks:
    """Checks shared by the hand-written pages (always run) and all public pages (after a build)."""

    def check(self, pages):
        titles, descriptions = {}, {}
        for path, url in pages:
            name = os.path.relpath(path, SITE).replace(os.sep, "/")
            with self.subTest(page=name):
                page = parse(path)
                self.assertEqual(len(page.h1s), 1, "h1 count")
                self.assertEqual(len(page.titles), 1, "title count")
                title = page.titles[0].strip()
                self.assertTrue(title)
                self.assertNotIn(title, titles, "title repeats %s" % titles.get(title))
                titles[title] = name
                desc = page.one("description")
                self.assertTrue(desc, "description")
                self.assertNotIn(desc, descriptions, "description repeats %s" % descriptions.get(desc))
                descriptions[desc] = name
                self.assertLessEqual(len(desc), 160, desc)
                self.assertFalse(desc.endswith(("...", "\u2026")), desc)
                self.assertTrue(desc.endswith("."), desc)
                self.assertEqual([link.get("href") for link in page.rel("canonical")], [url])
                for key in ("og:type", "og:site_name", "og:title", "og:description"):
                    self.assertTrue(page.one(key), key)
                self.assertEqual(page.one("og:url"), url)
                self.check_image(page)
                self.check_icons(page, path)
                self.check_jsonld(page, path, url, desc)

    def check_image(self, page):
        image = page.one("og:image")
        self.assertTrue(image and image.startswith(SITE_URL), "og:image %r" % image)
        local = os.path.join(SITE, image[len(SITE_URL):])
        self.assertTrue(os.path.isfile(local), local)
        self.assertEqual((page.one("og:image:width"), page.one("og:image:height")), ("1200", "630"))
        self.assertEqual(jpeg_size(local), (1200, 630))
        self.assertEqual(page.one("og:image:alt"), build_pages.PREVIEW_ALT)
        self.assertEqual(page.one("twitter:card"), "summary_large_image")

    def check_icons(self, page, path):
        icons = page.rel("icon") + page.rel("apple-touch-icon")
        self.assertEqual(sorted(os.path.basename(i["href"]) for i in icons),
                         ["apple-touch-icon.png", "favicon.ico", "favicon.svg"])
        for icon in icons:
            target = os.path.normpath(os.path.join(os.path.dirname(path), icon["href"]))
            self.assertTrue(os.path.isfile(target), icon["href"])

    def check_jsonld(self, page, path, url, desc):
        name = os.path.relpath(path, SITE).replace(os.sep, "/")
        if name == "index.html" or name.startswith("topics/"):
            self.assertTrue(page.jsonld, "JSON-LD missing")
        for block in page.jsonld:
            data = json.loads(block)
            for value in urls_in(data):
                self.assertTrue(value.startswith(SITE_URL), value)
            types = {node["@type"]: node for node in nodes(data)}
            if name == "index.html":
                self.assertEqual(types["WebSite"]["description"], desc)
            if name.startswith("topics/"):
                self.assertIn("CollectionPage", types)
                crumbs = types["BreadcrumbList"]["itemListElement"]
                self.assertEqual([c["position"] for c in crumbs], list(range(1, len(crumbs) + 1)))
                self.assertEqual(crumbs[-1]["item"], url)
                expected = "Topics" if name == "topics/index.html" else page.h1s[0]
                self.assertEqual(types["CollectionPage"]["name"], expected)


class HandWrittenPages(PageChecks, unittest.TestCase):
    def test_home_and_privacy(self):
        self.check(public_pages(False))

    def test_home_title(self):
        page = parse(os.path.join(SITE, "index.html"))
        want = "Eastern Fathers Search: what the Church Fathers wrote, by topic"
        self.assertEqual(page.titles, [want])
        self.assertEqual(page.one("og:title"), want)


@unittest.skipUnless(BUILT, NOT_BUILT)
class BuiltPages(PageChecks, unittest.TestCase):
    def test_every_public_page(self):
        self.check(public_pages(True))

    def test_topic_h1_says_what_the_title_says(self):
        for path, url in public_pages(True):
            if url.startswith(SITE_URL + "topics/") and url != SITE_URL + "topics/":
                with self.subTest(page=url):
                    page = parse(path)
                    self.assertTrue(page.h1s[0].startswith("What the Eastern Fathers say about "), page.h1s[0])
                    self.assertEqual(page.titles[0], "%s | %s" % (page.h1s[0], NAME))

    def test_sitemap_matches_the_public_pages(self):
        ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
        urls = [e.text for e in ET.parse(os.path.join(SITE, "sitemap.xml")).iter(ns + "loc")]
        self.assertEqual(sorted(urls), sorted(u for _, u in public_pages(True)))
        for path, _ in public_pages(True):
            self.assertTrue(os.path.isfile(path), path)


class NotFoundPage(unittest.TestCase):
    PATH = os.path.join(SITE, "404.html")

    def test_noindex_one_h1_and_nothing_for_search_engines(self):
        page = parse(self.PATH)
        self.assertEqual(page.titles, ["Page not found | " + NAME])
        self.assertEqual(page.h1s, ["Page not found"])
        self.assertEqual(page.one("robots"), "noindex")
        self.assertEqual(page.rel("canonical"), [])
        self.assertEqual(page.jsonld, [])
        src = read(self.PATH)
        for gone in ("analytics.js", "config.js", "aria-current"):
            self.assertNotIn(gone, src)
        self.assertEqual(len(page.rel("icon") + page.rel("apple-touch-icon")), 3)

    def test_every_link_is_root_absolute_or_external_and_resolves(self):
        for ref in parse(self.PATH).refs:
            if ref.startswith(("https://", "mailto:", "#")):
                continue
            self.assertTrue(ref.startswith("/") and not ref.startswith("//"), ref)
            local = os.path.join(SITE, ref.lstrip("/"))
            if ref in ("/topics/", "/sources"):  # built pages
                if not BUILT:
                    continue
                local = os.path.join(local, "index.html") if ref.endswith("/") else local + ".html"
            elif ref == "/":
                local = os.path.join(SITE, "index.html")
            elif ref == "/privacy":
                local += ".html"
            self.assertTrue(os.path.isfile(local), ref)

    def test_search_form_and_shared_header_and_footer(self):
        src = read(self.PATH)
        self.assertIn('<form class="search" role="search" method="get" action="/">', src)
        self.assertIn('<input id="q" name="q" type="search"', src)
        self.assertIn(build_pages.footer_markup("/"), src)
        flat = src.replace("\n", "")
        self.assertIn(build_pages.header(NAME, "/", None).replace("\n", ""), flat)

    def test_wrangler_serves_it(self):
        self.assertRegex(read(os.path.join(ROOT, "wrangler.toml")), r'(?m)^not_found_handling = "404-page"$')


class Phrases(unittest.TestCase):
    def test_overrides(self):
        for name, phrase in (
                ("Person and work of Christ", "the person and work of Christ"),
                ("Eucharist and the Holy Mysteries", "the Eucharist and the Holy Mysteries"),
                ("Incarnation", "the Incarnation"),
                ("Trinity", "the Trinity"),
                ("Resurrection of the dead", "the resurrection of the dead"),
                ("Priesthood and pastoral office", "the priesthood and pastoral office"),
                ("Bridegroom and the Church as bride", "Christ the Bridegroom and the Church as bride"),
                ("Scripture and its interpretation", "Scripture and its interpretation"),
                ("Love of God and neighbour", "the love of God and neighbour")):
            self.assertEqual(build_pages.topic_phrase(name), phrase)
        self.assertEqual(build_pages.topic_phrase("The Church"), "the Church")
        self.assertEqual(build_pages.topic_phrase("Israel, the Law"), "Israel, the Law")


class Descriptions(unittest.TestCase):
    NAME = "Phrase longer than the word passages from"  # so that each tier is shorter than the one before

    def topic(self, length, name=NAME):
        return {"id": "prayer", "name": name, "definition": "d" * (length - 1) + "."}

    def test_each_tier_is_used_in_turn_and_never_cut(self):
        phrase = build_pages.topic_phrase(self.NAME)
        for i, tier in enumerate(build_pages.DESCRIPTION_TIERS):
            room = build_pages.DESCRIPTION_MAX - len(tier.format(phrase=phrase, definition=""))
            topic = self.topic(room)
            text = build_pages.page_description(topic)
            self.assertEqual(text, tier.format(phrase=phrase, definition=topic["definition"]), i)
            self.assertEqual(len(text), build_pages.DESCRIPTION_MAX)
            if i:  # one character shorter than this tier's limit is still too long for the tier before
                before = build_pages.DESCRIPTION_TIERS[i - 1].format(phrase=phrase, definition=topic["definition"])
                self.assertGreater(len(before), build_pages.DESCRIPTION_MAX)

    def test_a_full_stop_is_added(self):
        text = build_pages.page_description({"name": "Prayer", "definition": "Speaking to God"})
        self.assertTrue(text.endswith("Speaking to God."))

    def test_over_long_definition_fails_and_names_the_topic(self):
        with self.assertRaisesRegex(ValueError, self.NAME):
            build_pages.page_description(self.topic(150))

    @unittest.skipUnless(os.path.isfile(os.path.join(SITE, "data", "site.json")), "site/data is not built")
    def test_every_real_topic_fits(self):
        topics = json.loads(read(os.path.join(SITE, "data", "site.json")))["topics"]
        self.assertEqual(len(topics), 68)
        for topic in topics:
            self.assertLessEqual(len(build_pages.page_description(topic)), build_pages.DESCRIPTION_MAX)


class JsonLdEscaping(unittest.TestCase):
    def test_a_definition_cannot_close_the_script(self):
        topic = {"id": "prayer", "name": "Prayer </script>", "definition": "Ask </script><b>."}
        src = build_pages.page(NAME, topic, [], 0)
        page = Page(src)
        self.assertEqual(len(page.jsonld), 1)
        self.assertNotIn("<", page.jsonld[0])
        types = {n["@type"]: n for n in nodes(json.loads(page.jsonld[0]))}
        self.assertEqual(types["CollectionPage"]["about"]["name"], "Prayer </script>")
        self.assertIn("Ask </script><b>.", types["CollectionPage"]["description"])


if __name__ == "__main__":
    unittest.main()
