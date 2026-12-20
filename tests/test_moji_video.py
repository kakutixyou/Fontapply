"""Run Chromium against a local static server, without a user workspace."""
import json
import shutil
import subprocess
import unittest

from tests import test_moji_storage as storage


@unittest.skipUnless(storage.sync_playwright, "Requires Playwright")
class VideoTests(unittest.TestCase):
    setUp = storage.StorageTests.setUp
    tab = storage.StorageTests.tab

    def test_movie_cancel_and_export(self):
        page = self.tab()
        page.check("#clearBg")
        page.fill("#videoSeconds", "2")
        original = page.evaluate("[snapshot(), $('time').value]")
        page.click("#exportWebm")
        page.click("#cancelVideo")
        self.assertTrue(page.is_enabled("#exportWebm"))
        self.assertIn("中止", page.inner_text("#videoStatus"))
        with page.expect_download(timeout=15000) as result:
            page.click("#exportWebm")
        self.assertEqual(result.value.suggested_filename, "moji.webm")
        path = result.value.path()
        self.assertEqual(path.read_bytes()[:4], bytes.fromhex("1a45dfa3"))
        self.assertEqual(page.evaluate("[snapshot(), $('time').value]"), original)
        if shutil.which("ffprobe"):
            data = json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=width,height:packet=pts_time",
                "-of", "json", str(path),
            ]))
            self.assertEqual(data["streams"][0]["width"], 1600)
            self.assertEqual(data["streams"][0]["height"], 900)
            self.assertGreater(len(data["packets"]), 5)
            self.assertGreater(float(data["packets"][-1]["pts_time"]), 1.5)

    def test_unavailable_media_recorder(self):
        page = self.context.new_page()
        page.add_init_script("window.MediaRecorder = undefined")
        page.goto(self.url)
        self.assertTrue(page.is_disabled("#exportWebm"))
        self.assertTrue(page.is_enabled("#png"))
