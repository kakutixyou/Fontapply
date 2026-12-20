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

    def test_glyph_motion_in_preview_and_movie(self):
        page = self.tab()
        page.evaluate("""doc.base='ゴシック'; doc.text='AAA'; doc.bg='#000000'; doc.rules=[];
          doc.layers=[layer('fill', '#ffffff')]; index=0; commit()""")
        for op in ("rock", "pulse", "ripple"):
            page.select_option("#geometryKind", op)
            page.get_by_text("＋ ノード追加", exact=True).click()
            self.assertTrue(page.evaluate("""() => {
              render(ctx,doc,0);
              const start = $('stage').toDataURL();
              render(ctx,doc,.25);
              return validate(doc) && start !== $('stage').toDataURL();
            }"""))
            if op != "ripple":
                page.click("#undo")
        centers = page.evaluate("""() => {
          render(ctx,doc,0);
          const pixels=ctx.getImageData(0,0,1600,900).data;
          const heights=[0,0,0], totals=[0,0,0];
          ctx.font='900 240px sans-serif';
          const span=ctx.measureText('A').width;
          for (let i=0; i<pixels.length; i+=4) {
            if (pixels[i]<100) continue;
            const j=Math.floor((i/4%1600-800)/span+1.5);
            if (j>=0 && j<3) {
              heights[j]+=Math.floor(i/6400);
              totals[j]++;
            }
          }
          return heights.map((h,i)=>h/totals[i]);
        }""")
        self.assertAlmostEqual(centers[0]-centers[2], 72, delta=4)
        page.fill("#videoSeconds", "2")
        with page.expect_download(timeout=15000) as result:
            page.click("#exportWebm")
        if shutil.which("ffmpeg"):
            raw = subprocess.check_output([
                "ffmpeg", "-v", "error", "-i", str(result.value.path()),
                "-vf", "fps=5,scale=160:90,format=gray", "-f", "rawvideo", "-"
            ])
            centers = []
            for i in range(0, len(raw), 14400):
                frame = raw[i:i+14400]
                centers.append(sum((j//160)*v for j, v in enumerate(frame))/sum(frame))
            self.assertGreater(max(centers)-min(centers), 6)

    def test_export_options_roundtrip_and_timing(self):
        page = self.tab()
        old = page.evaluate("snapshot()")
        page.click("#fontRanges summary")
        page.check('#fontRanges input[value="AZ"]')
        page.fill("#extraGlyphs", "！𠮷")
        page.fill("#videoSeconds", "8")
        self.assertTrue(page.is_visible("#unsaved"))
        page.click("#recipes button:first-child")
        page.click("#persist")
        page.wait_for_function("loadedRevision === 1")
        with page.expect_download() as result:
            page.click("#save")
        saved = result.value.path().read_bytes()
        self.assertEqual(json.loads(saved)["videoSeconds"], 8)
        page.set_input_files("#open", {"name": "old.json", "mimeType": "application/json",
                                        "buffer": old.encode()})
        page.wait_for_function("$('videoSeconds').value === '4'")
        self.assertFalse(page.is_checked('#fontRanges input[value="AZ"]'))
        self.assertEqual(page.input_value("#extraGlyphs"), "")
        page.once("dialog", lambda d: d.accept())
        page.click("#resume")
        page.wait_for_function("$('videoSeconds').value === '8'")
        self.assertTrue(page.is_checked('#fontRanges input[value="AZ"]'))
        self.assertEqual(page.input_value("#extraGlyphs"), "！𠮷")
        self.assertEqual(page.evaluate("""() => {
            $('time').value = 0;
            $('play').click();
            animate(last + 2000);
            $('play').click();
            return $('time').valueAsNumber;
        }"""), 250)
        self.assertFalse(page.evaluate("validate({...doc, videoSeconds: 0})"))
        self.assertFalse(page.evaluate("validate({...doc, exportRanges: ['invalid']})"))
