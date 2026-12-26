import json
import os
import pathlib
import shutil
import subprocess
import unittest

from fsearch.redact import MAX_QUERY, MAX_REQUEST, REDACTED, analytics_text, is_sensitive, normalise

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SAMPLES = [
    "repentance", "  Humbleness   of\tMind  ", "FASTING", "mail me at a@b.c", "call 9876543210", "call 98765",
    "12345", "123456", "visit http://example.org/x", "ftp://host", "www.thing", "see church.com now", "prayer.in",
    "St. Ephrem", "Psalm 118, 119", "x" * 200, "word " * 40, "Hexæmeron Café", "", "   ", "café   nbsp",
    "emoji \U0001f600 " * 30, "a.b", "Homily 15.5", "the end.", "john 3:16", "1 Timothy vi. 17",
    "call 98765 43210", "+91 98765 43210", "98765-43210", "(044) 2345-6789", "98 76 54 32", "9876 5432", "1234 567",
    "Psalm 118, 119", "psalm 118 119 120", "chapter 12 section 34 paragraph 5", "a 1 2 3 4 5 6 7 8", "3.16 4.12 5.1", "98765.43210",
]


class Redaction(unittest.TestCase):
    def test_at_sign_digits_and_urls_are_dropped_whole(self):
        for text in ("write to me@home", "tel 0123456789", "https://x.test/a", "www.example", "my.site.org page", "ab@"):
            self.assertTrue(is_sensitive(text), text)
            self.assertEqual(analytics_text(text, MAX_QUERY), REDACTED)

    def test_ordinary_queries_pass(self):
        for text in ("repentance", "Psalm 118", "john 3:16", "St. Ephrem on the cross", "12345", "Homily 15.5"):
            self.assertFalse(is_sensitive(text), text)

    def test_normalise(self):
        self.assertEqual(normalise("  Humbleness   of\tMind ", 80), "humbleness of mind")
        self.assertEqual(normalise("a" * 200, MAX_QUERY), "a" * 80)
        self.assertEqual(normalise("word " * 40, MAX_QUERY), ("word " * 16).strip())
        self.assertEqual(len(normalise("b" * 200, MAX_REQUEST)), 120)
        self.assertEqual(analytics_text("   ", 80), "")

    def test_sensitivity_checked_before_truncation(self):
        self.assertEqual(analytics_text("a" * 100 + " me@x.org", MAX_QUERY), REDACTED)


NODE_SCRIPT = ("const m=require(process.argv[1]);const s=JSON.parse(process.argv[2]);"
               "console.log(JSON.stringify(s.map(t=>[m.isSensitive(t),m.analyticsText(t,m.MAX_QUERY),m.analyticsText(t,m.MAX_REQUEST)])));")
NODE_ESM_SCRIPT = ("import(process.argv[1]).then(m=>{const s=JSON.parse(process.argv[2]);"
                   "console.log(JSON.stringify(s.map(t=>[m.isSensitive(t),m.analyticsText(t,m.MAX_QUERY),m.analyticsText(t,m.MAX_REQUEST)])));});")


@unittest.skipUnless(shutil.which("node"), "node not installed")
class JsParity(unittest.TestCase):
    """site/analytics.js and functions/_lib/redact.js must filter exactly like fsearch/redact.py."""

    def want(self):
        return [[is_sensitive(t), analytics_text(t, MAX_QUERY), analytics_text(t, MAX_REQUEST)] for t in SAMPLES]

    def test_client_js_matches_python(self):
        out = subprocess.run(["node", "-e", NODE_SCRIPT, os.path.join(ROOT, "site", "analytics.js"), json.dumps(SAMPLES)],
                             capture_output=True, text=True, encoding="utf-8", check=True).stdout
        self.assertEqual(json.loads(out), self.want())

    def test_server_js_matches_python(self):
        url = pathlib.Path(ROOT, "functions", "_lib", "redact.js").as_uri()
        out = subprocess.run(["node", "-e", NODE_ESM_SCRIPT, url, json.dumps(SAMPLES)],
                             capture_output=True, text=True, encoding="utf-8", check=True).stdout
        self.assertEqual(json.loads(out), self.want())

    def test_phone_numbers_are_redacted(self):
        for text in ("call 98765 43210", "+91 98765 43210", "98765-43210", "(044) 2345-6789"):
            self.assertTrue(is_sensitive(text), text)
        for text in ("Psalm 118, 119", "john 3:16", "chapter 12 section 34 paragraph 5"):
            self.assertFalse(is_sensitive(text), text)


class SiteFiles(unittest.TestCase):
    def test_config_ships_with_beacon_off(self):
        with open(os.path.join(ROOT, "site", "config.js"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertIn('cfBeaconToken: ""', src)
        self.assertNotIn("goatcounter", src.lower())
        self.assertIn("gparampil/eastern-fathers-search/issues/new", src)

    def test_all_site_paths_are_relative(self):
        import re
        for name in ("index.html", "privacy.html", "search.js", "analytics.js"):
            with open(os.path.join(ROOT, "site", name), encoding="utf-8") as fh:
                src = fh.read()
            self.assertIsNone(re.search(r"""(?:src|href)=["']/(?!/)""", src), name)
            self.assertIsNone(re.search(r"""fetch\(["']/""", src), name)

    def test_hand_written_pages_share_the_generated_footer(self):
        import re
        from fsearch.build_pages import footer_markup
        for name, prefix in (("index.html", ""), ("privacy.html", ""), (os.path.join("admin", "index.html"), "../"), ("404.html", "/")):
            with open(os.path.join(ROOT, "site", name), encoding="utf-8") as fh:
                src = fh.read()
            found = re.findall(r'<footer class="site-foot">.*?</footer>', src, flags=re.S)
            self.assertEqual(found, [footer_markup(prefix)], name)

    def test_footer_links_to_the_public_source_repository(self):
        from fsearch.build_pages import footer_markup
        self.assertIn('href="https://github.com/gparampil/eastern-fathers-search"', footer_markup(""))

    def test_privacy_page_is_dated_and_makes_no_stale_claims(self):
        with open(os.path.join(ROOT, "site", "privacy.html"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertIn("Last updated 20 December 2026", src)
        self.assertNotIn("to the minute", src)


if __name__ == "__main__":
    unittest.main()


class BuildPagesSeo(unittest.TestCase):
    def test_titles_sitemap_and_robots(self):
        import tempfile
        from fsearch import SITE_URL, build_pages
        self.assertEqual(build_pages.page_title("Eastern Fathers Search", {"name": "Fasting"}),
                         "What the Eastern Fathers say about fasting | Eastern Fathers Search")
        self.assertEqual(build_pages.topic_phrase("The Church"), "the Church")
        self.assertEqual(build_pages.topic_phrase("Israel, the Law"), "Israel, the Law")
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "topics"))
        for n in ("fasting", "prayer"):
            open(os.path.join(d, "topics", n + ".html"), "w").close()
        self.assertEqual(build_pages.write_sitemap_and_robots(os.path.join(d, "topics"), d), 6)
        with open(os.path.join(d, "sitemap.xml"), encoding="utf-8") as fh:
            xml = fh.read()
        self.assertIn("<loc>%s</loc>" % SITE_URL, xml)
        self.assertIn("<loc>%stopics/fasting</loc>" % SITE_URL, xml)
        self.assertIn("<loc>%sprivacy</loc>" % SITE_URL, xml)
        self.assertIn("<loc>%stopics/</loc>" % SITE_URL, xml)
        self.assertIn("<loc>%ssources</loc>" % SITE_URL, xml)
        self.assertNotIn("topics/index", xml)
        self.assertNotIn(".html</loc>", xml)
        with open(os.path.join(d, "robots.txt"), encoding="utf-8") as fh:
            self.assertIn("Sitemap: %ssitemap.xml" % SITE_URL, fh.read())
