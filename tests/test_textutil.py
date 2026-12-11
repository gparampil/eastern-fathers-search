import unittest

from fsearch.textutil import STOPWORDS, slugify, stem, tokenize


class Text(unittest.TestCase):
    def test_variants_meet_in_one_stem(self):
        self.assertEqual(len({stem(w) for w in ("baptize", "baptized", "baptizing")}), 1)
        self.assertEqual(stem("churches"), stem("church"))
        self.assertEqual(stem("mysteries"), "mystery")

    def test_short_and_protected_words(self):
        for w in ("is", "us", "bus", "grace", "glass"):
            self.assertEqual(stem(w), w if w != "grace" else "grac")

    def test_tokenize_folds_diacritics_and_ligatures(self):
        self.assertEqual(tokenize("Hexæmeron"), ["hexaemeron"])
        self.assertEqual(tokenize("café naïve"), ["cafe", "naiv"])

    def test_stopwords_and_apostrophes(self):
        self.assertEqual(tokenize("The Spirit of God's thee"), ["spirit", "god"])
        self.assertIn("the", STOPWORDS)

    def test_slugify(self):
        self.assertEqual(slugify("On the Holy Spirit!"), "on-the-holy-spirit")


if __name__ == "__main__":
    unittest.main()
