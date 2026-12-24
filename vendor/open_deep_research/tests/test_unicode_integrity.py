import unittest

from open_deep_research.unicode_integrity import (
    replacement_character_count,
    should_retry_corrupted_text,
)


class UnicodeIntegrityTest(unittest.TestCase):
    def test_counts_unicode_replacement_characters(self):
        self.assertEqual(replacement_character_count("来实\ufffd\ufffd"), 2)
        self.assertEqual(replacement_character_count("通过订书肽来实现"), 0)

    def test_retry_is_bounded(self):
        self.assertTrue(should_retry_corrupted_text("来实\ufffd\ufffd", 0, 2))
        self.assertTrue(should_retry_corrupted_text("来实\ufffd\ufffd", 1, 2))
        self.assertFalse(should_retry_corrupted_text("来实\ufffd\ufffd", 2, 2))
        self.assertFalse(should_retry_corrupted_text("通过订书肽来实现", 0, 2))


if __name__ == "__main__":
    unittest.main()
