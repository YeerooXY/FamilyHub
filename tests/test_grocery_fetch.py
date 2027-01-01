import gzip
import io
import unittest
from unittest.mock import patch

from music_web import grocery_sites


class Answer(io.BytesIO):
    def __init__(self, data, packed):
        super().__init__(data)
        self.headers = {"Content-Encoding": "gzip"} if packed else {}


class FetchPage(unittest.TestCase):
    def fetch(self, data, packed=True):
        with patch.object(grocery_sites, "urlopen", return_value=Answer(data, packed)) as asked:
            page = grocery_sites.fetch_page("https://shop.test/list")
        self.assertEqual(asked.call_args[0][0].get_header("Accept-encoding"), "gzip")
        return page

    def test_plain_and_packed_pages_read_the_same(self):
        text = "<loc>sütőtök</loc>" * 600_000  # longer than the 8 MB at which Auchan's list failed
        self.assertEqual(self.fetch(text.encode(), packed=False), text)
        self.assertEqual(self.fetch(gzip.compress(text.encode(), 1)), text)

    def test_too_large_broken_and_cut_pages_are_refused(self):
        whole = gzip.compress(b"a page that goes on " * 500)
        with patch.object(grocery_sites, "LIMIT", 5000), self.assertRaisesRegex(ValueError, "too large"):
            self.fetch(whole)
        for data, reason in ((whole[:-20], "incomplete"), (b"no gzip at all", "unpacked")):
            with self.assertRaisesRegex(ValueError, reason):
                self.fetch(data)


if __name__ == "__main__":
    unittest.main()
