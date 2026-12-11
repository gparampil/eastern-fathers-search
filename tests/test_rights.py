import unittest

from fsearch import rights
from fsearch.miniyaml import parse_flat, strip_comment
from tests.helpers import make_source

PD = 'title: "Sample"\nlicense: "public-domain"\npublished_original: 1890\ntags: [patristic]\n'


class MiniYaml(unittest.TestCase):
    def test_quotes_and_comments(self):
        meta = parse_flat('license: "in-copyright"   # "(c) Reserved"\nname: plain # note\n'
                          'url: "http://x/#frag"\nlist:\n  - a: b\nyear: 1898\n')
        self.assertEqual(meta["license"], "in-copyright")
        self.assertEqual(meta["name"], "plain")
        self.assertEqual(meta["url"], "http://x/#frag")
        self.assertEqual(meta["year"], "1898")
        self.assertNotIn("a", meta)  # indented item colons are not top-level keys

    def test_strip_comment_keeps_hash_in_quotes(self):
        self.assertEqual(strip_comment('"a # b" # c'), '"a # b"')


class Gate(unittest.TestCase):
    def scan(self, files, mode="public"):
        return {i["slug"]: i for i in rights.scan(make_source(files), mode)}

    def test_public_domain_variants_pass(self):
        got = self.scan({
            "a-one": (PD, "text"),
            "b-two": (PD.replace('"public-domain"', "public-domain"), "text"),
            "c-three": (PD.replace('"public-domain"', '"Public Domain"'), "text"),
        })
        self.assertTrue(all(i["included"] for i in got.values()))

    def test_private_circulation_never_passes_in_any_mode(self):
        files = {"item-x": ('license: "private-circulation"\n', "t"),
                 "item-y": ('license: "in-copyright / private-circulation"\n', "t")}
        for mode in ("public", "private"):
            for slug, item in self.scan(files, mode).items():
                self.assertFalse(item["included"], (mode, slug))
                self.assertEqual(item["tier"], "never")

    def test_non_public_domain_rejected_in_public_mode(self):
        files = {"fair": ('license: "fair-use / educational"\n', "t"),
                 "cc": ('license: "in-copyright"\n', "t"),
                 "church": ('license: "copyright Some Church / fair-use"\n', "t")}
        for item in self.scan(files, "public").values():
            self.assertFalse(item["included"])

    def test_private_mode_admits_only_copyright_tier(self):
        files = {"cc": ('license: "in-copyright"\n', "t"),
                 "fair": ('license: "fair-use / educational"\n', "t"),
                 "pd": (PD, "t")}
        got = self.scan(files, "private")
        self.assertTrue(got["cc"]["included"])
        self.assertTrue(got["pd"]["included"])
        self.assertFalse(got["fair"]["included"])

    def test_late_year_overrides_public_domain_label(self):
        meta = PD.replace("1890", "1890") + "published_translation: 1956\n"
        item = self.scan({"late": (meta, "text")})["late"]
        self.assertFalse(item["included"])
        self.assertIn("1956", item["reason"])

    def test_isbn_or_rights_reserved_in_front_matter_overrides(self):
        item = self.scan({"isbn": (PD, "Title\nISBN: 0-8091-0261-7\nbody")})["isbn"]
        self.assertFalse(item["included"])
        item = self.scan({"nometayear": ('license: "public-domain"\n', "x\nALL RIGHTS RESERVED\n")})["nometayear"]
        self.assertFalse(item["included"])

    def test_old_boilerplate_with_pre_1931_year_passes(self):
        txt = "Cambridge 1909\nAll rights reserved\nDigitized in 2007 with funding\n"
        self.assertTrue(self.scan({"old": (PD, txt)})["old"]["included"])
        txt2 = "Press 1957\nCopyright 1957 by Someone. All rights reserved\n"
        self.assertFalse(self.scan({"old2": (PD, txt2)})["old2"]["included"])

    def test_out_of_scope_tag_excluded(self):
        meta = PD + "tags: [bible, reference]\n"
        self.assertFalse(self.scan({"bib": (meta, "t")})["bib"]["included"])

    def test_pairing_both_directions(self):
        got = self.scan({"only-txt": (None, "t"), "only-meta": (PD, None)})
        self.assertEqual(got["only-txt"]["reason"], "no metadata file")
        self.assertEqual(got["only-meta"]["reason"], "no text file")

    def test_public_manifest_lists_included_only(self):
        import json, os
        d = make_source({"ok": (PD, "t"), "no": ('license: "in-copyright"\n', "t")})
        items = rights.scan(d, "public")
        out = make_source({})
        manifest, excluded = rights.write_manifest(items, out, "public")
        with open(os.path.join(out, "manifest.json"), encoding="utf-8") as fh:
            saved = json.load(fh)
        self.assertEqual([i["slug"] for i in saved["included"]], ["ok"])
        self.assertNotIn("no", json.dumps(saved))
        self.assertEqual(len(excluded), 1)


if __name__ == "__main__":
    unittest.main()
