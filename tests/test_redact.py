import json
import os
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


@unittest.skipUnless(shutil.which("node"), "node not installed")
class JsParity(unittest.TestCase):
    """site/analytics.js must filter exactly like fsearch/redact.py."""

    def test_js_matches_python(self):
        script = ("const m=require(process.argv[1]);const s=JSON.parse(process.argv[2]);"
                  "console.log(JSON.stringify(s.map(t=>[m.isSensitive(t),m.analyticsText(t,m.MAX_QUERY),m.analyticsText(t,m.MAX_REQUEST)])));")
        out = subprocess.run(["node", "-e", script, os.path.join(ROOT, "site", "analytics.js"), json.dumps(SAMPLES)],
                             capture_output=True, text=True, encoding="utf-8", check=True).stdout
        want = [[is_sensitive(t), analytics_text(t, MAX_QUERY), analytics_text(t, MAX_REQUEST)] for t in SAMPLES]
        self.assertEqual(json.loads(out), want)

    def test_nothing_loaded_when_unconfigured(self):
        script = ("global.window={EFS_CONFIG:{goatcounter:''}};global.document={head:{appendChild(){throw new Error('loaded')}},"
                  "createElement(){throw new Error('created')}};const m=require(process.argv[1]);"
                  "console.log(JSON.stringify([m.enabled,m.track('x','y')]));")
        out = subprocess.run(["node", "-e", script, os.path.join(ROOT, "site", "analytics.js")],
                             capture_output=True, text=True, encoding="utf-8", check=True).stdout
        self.assertEqual(json.loads(out), [False, False])


class SiteFiles(unittest.TestCase):
    def test_config_ships_with_analytics_off(self):
        with open(os.path.join(ROOT, "site", "config.js"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertIn('goatcounter: ""', src)
        self.assertIn("georgeparamp/eastern-fathers-search/issues/new", src)

    def test_all_site_paths_are_relative(self):
        import re
        for name in ("index.html", "privacy.html", "search.js", "analytics.js"):
            with open(os.path.join(ROOT, "site", name), encoding="utf-8") as fh:
                src = fh.read()
            self.assertIsNone(re.search(r"""(?:src|href)=["']/(?!/)""", src), name)
            self.assertIsNone(re.search(r"""fetch\(["']/""", src), name)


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
        self.assertEqual(build_pages.write_sitemap_and_robots(os.path.join(d, "topics"), d), 3)
        with open(os.path.join(d, "sitemap.xml"), encoding="utf-8") as fh:
            xml = fh.read()
        self.assertIn("<loc>%s</loc>" % SITE_URL, xml)
        self.assertIn("<loc>%stopics/fasting.html</loc>" % SITE_URL, xml)
        with open(os.path.join(d, "robots.txt"), encoding="utf-8") as fh:
            self.assertIn("Sitemap: %ssitemap.xml" % SITE_URL, fh.read())
