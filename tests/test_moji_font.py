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
    action = storage.StorageTests.action

    def test_export(self):
        page = self.tab()
        page.evaluate("doc.text='あAA'; doc.rules=[]; commit()")
        with page.expect_download() as result:
            page.click("#fontManifest")
        data = json.loads(result.value.path().read_bytes())
        self.assertEqual(data, dict.fromkeys("あA", page.evaluate("doc.base")))

    def test_range_keeps_preview_assignments(self):
        page = self.tab()
        page.evaluate("""doc.text='AB'; doc.base='Mono';
          doc.rules=[{group:'all', chars:'', rate:100, font:'明朝', start:2, end:2}];
          commit()""")
        page.click("#fontRanges summary")
        page.check('#fontRanges input[value="AZ"]')
        page.check('#fontRanges input[value="ァヶー"]')
        page.check('#fontRanges input[value="09"]')
        page.check('#fontRanges input[value="az"]')
        with page.expect_download() as result:
            page.click("#fontManifest")
        data = json.loads(result.value.path().read_bytes())
        self.assertEqual(len(data), 149)
        self.assertEqual(data.pop("B"), "明朝")
        self.assertEqual(set(data.values()), {"Mono"})
        self.assertTrue(set("アワオンーZz09") <= data.keys())

    def test_direct_download(self):
        import socket
        import threading
        import time
        import uvicorn
        from python_backend.main import app

        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
            server = uvicorn.Server(uvicorn.Config(app, lifespan="off", log_level="warning"))
            thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
            thread.start()
            try:
                for _ in range(100):
                    if server.started:
                        break
                    time.sleep(0.05)
                page = self.context.new_page()
                page.goto(origin + "/moji/")
                page.evaluate("""doc.text='あA'; doc.base='Noto Sans JP';
                  doc.rules=[{group:'latin', chars:'', rate:100, font:'明朝'}]; commit()""")
                page.click("#fontRanges summary")
                page.check('#fontRanges input[value="ぁゖ"]')
                page.check('#fontRanges input[value="AZ"]')
                page.fill("#extraGlyphs", "あZ！")
                page.click("#buildFont")
                self.assertEqual(page.inner_text("#fontStatus"), "113 文字")
                inputs = page.locator("#fontSources input")
                self.assertEqual(inputs.count(), 2)
                kana = "".join(map(chr, range(ord("ぁ"), ord("ゖ")+1))) + "！"
                latin = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
                for i, (char, width) in enumerate([(kana, 2000), (latin, 1200)]):
                    inputs.nth(i).set_input_files({
                        "name": "source.ttf", "mimeType": "font/ttf",
                        "buffer": build_font({c: shape(width) for c in char}, {}, "ttf"),
                    })
                posts = []
                page.on("request", lambda r: posts.append(r.url) if r.method == "POST" else None)
                page.fill("#fontFamily", "invalid/name")
                page.click("#saveFont")
                self.assertIn("書体名", page.inner_text("#fontStatus"))
                self.assertEqual(posts, [])
                page.fill("#fontFamily", "星空 ABC")
                for fmt in ("ttf", "otf"):
                    page.select_option("#fontFormat", fmt)
                    with page.expect_download(timeout=5000) as result:
                        page.click("#saveFont")
                    self.assertEqual(result.value.suggested_filename, "Moji-星空 ABC." + fmt)
                    with TTFont(result.value.path()) as font:
                        self.assertEqual(font["name"].getDebugName(1), "星空 ABC")
                        ps = font["name"].getDebugName(6)
                        self.assertTrue(ps.isascii())
                        if fmt == "otf":
                            self.assertEqual(font["CFF "].cff.fontNames, [ps])
                        cmap = font.getBestCmap()
                        self.assertEqual(set(cmap), set(map(ord, kana + latin)))
                        self.assertEqual([font["hmtx"][cmap[ord(c)]][0] for c in "あAZん"], [1000, 600, 600, 1000])
                self.assertEqual(page.input_value("#copy"), "あA")
                page.click("#closeFont")
                self.action(page, "persist", "保存しました")
                page.click("#buildFont")
                page.fill("#fontFamily", "変更")
                page.click("#closeFont")
                page.once("dialog", lambda dialog: dialog.accept())
                page.click("#resume")
                page.wait_for_function("$('fontFamily').value === '星空 ABC'")
                url = origin + "/api/moji/font/ttf"
                self.assertEqual(page.request.post(url, headers={"Origin": "https://example.org"}).status, 403)
                self.assertEqual(page.request.post(url, headers={"Origin": origin},
                                                   multipart={"mapping": "{}"}).status, 422)
            finally:
                server.should_exit = True
                thread.join(timeout=5)
