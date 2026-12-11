import unittest

from fsearch import split
from fsearch.textutil import roman_to_int

FOOT = "\n12\nBook I\n\n--- Page 3 ---\n\n"


class Furniture(unittest.TestCase):
    def test_footer_and_marker_removed(self):
        lines = ["alpha beta", "gamma", "41", "Book I", "", "--- Page 5 ---", "", "delta"]
        out = [t for _, t in split.strip_pdf_furniture(lines)]
        self.assertEqual([t for t in out if t.strip()], ["alpha beta", "gamma", "delta"])

    def test_dehyphenate_across_blank_lines(self):
        lines = [(1, "the grati-"), (2, ""), (3, "fication of all")]
        self.assertEqual(split.dehyphenate(lines)[0][1], "the gratification of all")

    def test_dash_with_space_is_not_joined(self):
        lines = [(1, "word -"), (2, "next")]
        self.assertEqual(len(split.dehyphenate(lines)), 2)

    def test_footnote_digits_only_when_glued(self):
        self.assertEqual(split.clean_footnote_digits("whose hyssop12 purified; Watchers,24 came"),
                         "whose hyssop purified; Watchers, came")
        self.assertEqual(split.clean_footnote_digits("Ps. 23 and A.D. 350 stay"), "Ps. 23 and A.D. 350 stay")
        self.assertEqual(split.clean_footnote_digits("1. Stanza number kept"), "1. Stanza number kept")


class Paragraphs(unittest.TestCase):
    def test_numbered_sections_and_gap_tolerance(self):
        lines = [(i, s) for i, s in enumerate([
            "1. First section line one that is long enough to count as a full wrapped line here",
            "continues on the second line of the first section until it ends here at last.",
            "2. Second section begins here and also runs a good long way across the column",
            "4. Third (number three is missing in the source) and still starts a new one"])]
        paras = split.paragraphs(lines, "pdf", False)
        self.assertEqual([p[0] for p in paras], [1, 2, 4])

    def test_inline_list_number_is_not_a_section(self):
        lines = [(0, "1. Opening statement of the section and some more words to fill the line out")]
        lines.append((1, "17. This line starts with a far larger number and stays inside section one text"))
        paras = split.paragraphs(lines, "pdf", False)
        self.assertEqual(len(paras), 1)

    def test_plain_style_drops_refrains_and_keeps_stanza_numbers(self):
        lines = [(0, "R., Blessed be He!"), (1, "3. A stanza of the hymn."), (2, ""), (3, "Unnumbered stanza text.")]
        paras = split.paragraphs(lines, "plain", True)
        self.assertEqual(paras, [(3, "A stanza of the hymn."), (None, "Unnumbered stanza text.")])

    def test_slivers_merge_and_long_paragraphs_split(self):
        chunks = split.build_chunks([(1, "short one."), (1, "x" * 300 + ".")])
        self.assertEqual(len(chunks), 1)
        long_text = ". ".join("Sentence number %d is here" % i for i in range(200)) + "."
        parts = split.split_long(long_text)
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(len(p) <= split.SPLIT_ABOVE for p in parts))
        self.assertEqual(" ".join(parts), long_text)


class EditorialPrefix(unittest.TestCase):
    def test_argument_dropped_before_first_numbered_section(self):
        lines = [(1, "The Argument."), (2, "An editor summarises the homily."), (3, "1. Now the Father speaks.")]
        title, rest = split.drop_editorial_prefix(lines)
        self.assertEqual(rest[0][1], "1. Now the Father speaks.")

    def test_subtitle_kept_as_title_not_body(self):
        lines = [(1, "To Eustathius the Philosopher."), (2, "Much distressed as I was by fortune...")]
        title, rest = split.drop_editorial_prefix(lines)
        self.assertEqual(title, "To Eustathius the Philosopher.")
        self.assertEqual(len(rest), 1)


class Segmenting(unittest.TestCase):
    PROFILE = {
        "short": "t1", "style": "pdf", "author": "Test Father", "author_short": "Test",
        "auto_rules": True, "skip_markers": [r"^INTRODUCTION\b"], "anchors": [],
        "works": [("treatise on testing", "On Testing", "testing")],
    }

    def run_segment(self, text):
        lines = text.split("\n")
        cleaned = split.strip_pdf_furniture(lines)
        return split.segment(cleaned, self.PROFILE, "t1")

    def test_work_unit_and_skip(self):
        text = "\n".join([
            "INTRODUCTION TO THE TREATISE", "The editor says many things here.", "",
            "treatise on testing.", "————————————", "Book I.",
            "1. First body paragraph of the treatise goes on for a good while yes.",
            "2. Second body paragraph of the treatise goes on as well for a while.",
            "Book II.", "1. Another book starts with its own numbering right here ok."])
        works = self.run_segment(text)
        self.assertEqual(len(works), 1)
        self.assertEqual([u.label for u in works[0]["units"]], ["Book 1", "Book 2"])
        joined = " ".join(s for u in works[0]["units"] for _, s in u.lines)
        self.assertNotIn("editor", joined)

    def test_roman_numerals(self):
        self.assertEqual([roman_to_int(x) for x in ("IV", "XIV", "CCCLXVI")], [4, 14, 366])

    def test_anchor_check_fails_loudly(self):
        prof = dict(self.PROFILE, auto_rules=False, anchors=[("work", 2, "Chapter I.", "treatise on testing")])
        cleaned = split.strip_pdf_furniture(["a", "Something else", "c"])
        with self.assertRaises(split.SplitError):
            split.segment(cleaned, prof, "t1")


if __name__ == "__main__":
    unittest.main()
