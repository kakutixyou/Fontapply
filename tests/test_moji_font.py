import json
import unittest
from io import BytesIO

from fontTools.ttLib import TTFont
from python_backend.services.moji_font import build_font
from tests import test_moji_storage as storage


def shape(width):
    return {"em": 2000, "width": width, "contours": [{"closed": True, "points": [
        {"x": 100, "y": 0, "handleOut": {"x": 150, "y": 600}},
        {"x": 400, "y": 900}, {"x": 800, "y": 0},
    ]}]}


class FontTests(unittest.TestCase):
    def test_cross_format_and_supplementary_plane(self):
        sources = {"a": build_font({"あ": shape(2000)}, {}, "ttf"),
                   "b": build_font({"A": shape(1200)}, {}, "otf")}
        for fmt in ("ttf", "otf"):
            raw = build_font({"あ": "a", "A": "b", "𠮷": shape(1700)}, sources, fmt)
            font = TTFont(BytesIO(raw))
            self.assertIn("glyf" if fmt == "ttf" else "CFF ", font)
            cmap = font.getBestCmap()
            self.assertEqual(set(cmap), set(map(ord, "あA𠮷")))
            for char, width in zip("あA𠮷", (1000, 600, 850)):
                self.assertEqual(font["hmtx"][cmap[ord(char)]], (width, 50))

    def test_missing_and_open(self):
        with self.assertRaises(ValueError):
            build_font({"A": "missing"}, {}, "ttf")
        glyph = shape(900)
        glyph["contours"][0]["closed"] = False
        with self.assertRaises(ValueError):
            build_font({"A": glyph}, {}, "otf")


@unittest.skipUnless(storage.sync_playwright, "Requires Playwright")
class ManifestTests(unittest.TestCase):
    setUp = storage.StorageTests.setUp
    tab = storage.StorageTests.tab

    def test_export(self):
        page = self.tab()
        page.evaluate("doc.text='あAA'; doc.rules=[]; commit()")
        with page.expect_download() as result:
            page.click("#fontManifest")
        data = json.loads(result.value.path().read_bytes())
        self.assertEqual(data, dict.fromkeys("あA", page.evaluate("doc.base")))
