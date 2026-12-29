# Tests for the paraphrase approval check, using a made-up original text.
# The sample is an excerpt trimmed from the site's build script. Left out here, as there:
# the typography checks on the paraphrase, passage selection and page rendering.
import unittest

from approved_paraphrase import checked_plain, fail

ORIGINAL = "A patient gardener does not dig up the seed to see whether it has grown."
PLAIN = "Give things time. Do not keep checking on what is still growing."
# Recorded when the paraphrase was approved. Deliberately a fixed value, not computed here.
APPROVED = "bb71481507e8cbfb195f2c000100f84e5abce64f9724c1d83fe5dc196be91912"


class CheckedPlainTest(unittest.TestCase):
    def ref(self, **fields):
        return {"id": "example-1", **fields}

    def assertStops(self, message, ref, text=ORIGINAL):
        with self.assertRaisesRegex(ValueError, message):
            checked_plain(ref, text, fail)

    def test_matching_original_passes(self):
        self.assertEqual(checked_plain(self.ref(plain=PLAIN, plain_of=APPROVED), ORIGINAL, fail), PLAIN)

    def test_changed_original_stops_the_build(self):
        self.assertStops("original has changed .* needs a fresh review",
                         self.ref(plain=PLAIN, plain_of=APPROVED), ORIGINAL.replace("seed", "seeds"))

    def test_missing_hash_stops_the_build(self):
        self.assertStops("must appear together", self.ref(plain=PLAIN))

    def test_hash_without_paraphrase_stops_the_build(self):
        self.assertStops("must appear together", self.ref(plain_of=APPROVED))

    def test_blank_paraphrase_stops_the_build(self):
        self.assertStops("blank", self.ref(plain="  ", plain_of=APPROVED))

    def test_no_paraphrase_is_allowed(self):
        self.assertIsNone(checked_plain(self.ref(), ORIGINAL, fail))


if __name__ == "__main__":
    unittest.main()
