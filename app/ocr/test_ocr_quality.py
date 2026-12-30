# SPDX-FileCopyrightText: 2026 michaleiatrak-star
# SPDX-License-Identifier: AGPL-3.0-only
import json
import unittest
from pathlib import Path

from ocr_quality import failures, shares, total


class QualityTest(unittest.TestCase):
    TEXT = "Żaneta Łąk wniosła 41 206,95 zł – „zwrot” kosztów " * 5

    def test_order_of_lines_quotes_and_dashes_do_not_count(self):
        share = shares("Kwota 5 zł\n„Żółw” – tak", "Żółw tak\nKwota 5 zł")
        self.assertEqual((share["words"], share["polish"], share["numbers"], share["extra"]), ((5, 5), (2, 2), (1, 1), 0))

    def test_a_wrong_amount_and_a_lost_polish_letter_are_failures(self):
        good = shares(self.TEXT, self.TEXT)
        self.assertEqual(failures({"off": [good], "openvino": [good]}), [])
        amount = shares(self.TEXT, self.TEXT.replace("206,95", "206,96"))
        self.assertEqual(total([amount])["numbers"], 0.5)
        self.assertTrue(any("openvino: numbers" in line for line in failures({"off": [good], "openvino": [amount]})))
        letters = shares(self.TEXT, self.TEXT.replace("Ż", "Z"))
        self.assertTrue(any("openvino: polish" in line for line in failures({"off": [good], "openvino": [letters]})))

    def test_text_read_from_an_empty_page_is_a_failure(self):
        good = shares(self.TEXT, self.TEXT)
        self.assertEqual(failures({"off": [good, shares("", "szum")]}), ["off: text on an empty page"])

    def test_fixture_has_a_pattern_for_every_page(self):
        pages = json.loads((Path(__file__).parent / "fixtures" / "ocr-trudne.json").read_text(encoding="utf-8"))
        self.assertEqual(len(pages), 7)
        self.assertEqual([page["name"] for page in pages if not page["text"]], ["pusta strona"])


if __name__ == "__main__":
    unittest.main()
