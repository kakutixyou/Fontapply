"""Browser regression tests. Requires Playwright and Chromium, no production DB."""
import shutil
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None


@unittest.skipUnless(sync_playwright, "Install playwright for browser tests")
class StorageTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[1] / "moji_effects"
        server = ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(root))
        )
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        driver = sync_playwright().start()
        self.addCleanup(driver.stop)
        browser = driver.chromium.launch(executable_path=shutil.which("chromium"))
        self.addCleanup(browser.close)
        self.context = browser.new_context()
        self.url = f"http://127.0.0.1:{server.server_port}/"

    def tab(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        page.goto(self.url)
        return page

    def action(self, page, button, expected):
        page.evaluate("document.querySelector('#notice').textContent=''")
        page.click("#" + button)
        page.locator("#notice").filter(has_text=expected).wait_for()

    def test_stale_and_unread_tabs_cannot_overwrite(self):
        first, second = self.tab(), self.tab()
        first.fill("#copy", "初稿")
        self.action(first, "persist", "保存しました")
        second.fill("#copy", "未読")
        self.action(second, "persist", "上書きしませんでした")
        self.action(second, "resume", "復元しました")
        self.assertEqual(second.input_value("#copy"), "初稿")
        first.fill("#copy", "最新版")
        self.action(first, "persist", "保存しました")
        second.fill("#copy", "別案")
        self.action(second, "persist", "上書きしませんでした")
        self.assertEqual(second.input_value("#copy"), "別案")
        self.action(second, "resume", "復元しました")
        self.assertEqual(second.input_value("#copy"), "最新版")
        self.action(second, "persist", "保存しました")

    def test_legacy_snapshot(self):
        page = self.tab()
        page.evaluate("""async () => {
          await workspace({doc, files: []});
          const db = await new Promise(resolve => {
            const req = indexedDB.open("fontapply-moji");
            req.onsuccess = () => resolve(req.result);
          });
          const tx = db.transaction("projects", "readwrite");
          tx.objectStore("projects").put({doc, files: []}, slot);
          await new Promise(resolve => tx.oncomplete = resolve);
          db.close();
        }""")
        self.action(page, "persist", "上書きしませんでした")
        self.action(page, "resume", "復元しました")
        self.action(page, "persist", "保存しました")
        self.assertEqual(page.evaluate("async () => (await workspace()).revision"), 1)

    def test_fontapply_reopens_only_the_linked_project(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680}, "glyphs": {}}
        ))

        def open_project(project):
            page.goto(f"{self.url}?project={project}&mode=mix&text=Z")
            page.wait_for_function("!document.querySelector('#resume').disabled")

        open_project(23)
        page.fill("#copy", "秋のABC")
        page.click("#addRule")
        page.click("#switchMode")
        page.click("#clone")
        self.action(page, "persist", "保存しました")
        expected = page.evaluate("snapshot()")
        open_project(24)
        self.assertTrue(page.input_value("#copy").startswith("Z"))
        self.assertEqual(page.evaluate("doc.rules.length"), 0)
        open_project(23)
        self.assertEqual(page.evaluate("snapshot()"), expected)
        self.assertTrue(page.is_disabled("#undo"))
        page.click("#switchMode")
        self.assertEqual(page.evaluate("snapshot()"), expected)
        self.action(page, "persist", "保存しました")

    def test_pending_restore_does_not_replace_new_input(self):
        page = self.tab()
        page.fill("#copy", "保存した文章")
        self.action(page, "persist", "保存しました")
        page.evaluate("""() => {
          const read = workspace;
          let release;
          const delay = new Promise(resolve => {release = resolve});
          workspace = async () => {await delay; return read()};
          window.releaseRead = release;
          window.pendingRestore = restoreWorkspace(true);
        }""")
        page.fill("#copy", "入力中の文章")
        page.evaluate("() => { releaseRead(); return pendingRestore; }")
        self.assertEqual(page.input_value("#copy"), "入力中の文章")
        self.assertIn("維持しました", page.inner_text("#notice"))

    def test_saved_outlines_stay_frozen_until_explicit_refresh(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        widths = [640, 900]
        requests = []

        def outlines(route):
            requests.append(route.request.url)
            route.fulfill(json={
                "metrics": {"units_per_em": 1000, "cap_height": 680},
                "glyphs": {"0041": {
                    "width": widths[len(requests) - 1],
                    "contours": [{"closed": True, "points": [
                        {"x": 0, "y": 0}, {"x": 100, "y": 680}, {"x": 400, "y": 0}
                    ]}]
                }}
            })

        page.route("**/api/glyphs/saved/outlines?*", outlines)
        page.goto(self.url + "?project=8&mode=mix&text=A")
        page.wait_for_function("savedShapes.get('A')?.width === 640")
        page.fill("#copy", "ABC")
        image = page.evaluate("document.querySelector('#stage').toDataURL()")
        self.action(page, "persist", "保存しました")
        page.reload()
        page.wait_for_function("savedShapes.get('A')?.width === 640")
        self.assertEqual(len(requests), 1)
        self.assertEqual(page.evaluate("document.querySelector('#stage').toDataURL()"), image)
        page.click("#reloadGlyphs")
        page.wait_for_function("savedShapes.get('A')?.width === 900")
        self.assertNotEqual(page.evaluate("document.querySelector('#stage').toDataURL()"), image)
        self.action(page, "resume", "復元しました")
        self.assertEqual(page.evaluate("savedShapes.get('A').width"), 640)

    def test_reopen_effect_frame_with_local_font(self):
        font = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
        if not font.exists():
            self.skipTest("Local DejaVu Sans fixture unavailable")
        page = self.context.new_page()
        page.set_default_timeout(5000)
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680}, "glyphs": {}}
        ))
        page.goto(self.url + "?project=31&mode=mix")
        page.wait_for_function("outlineData !== null")
        page.fill("#copy", "ABC +123")
        page.set_input_files("#font", font)
        page.wait_for_function("doc.base.startsWith('File ')")
        page.click("#switchMode")
        page.uncheck("#lockFonts")
        page.click("#stack button:first-child")
        page.locator("#time").press("Home")
        before = page.evaluate("document.querySelector('#stage').toDataURL()")
        self.action(page, "persist", "保存しました")
        page.reload()
        page.wait_for_function("loadedRevision === 1")
        page.click("#switchMode")
        self.assertFalse(page.is_checked("#lockFonts"))
        self.assertEqual(page.input_value("#time"), "0")
        self.assertTrue(page.evaluate("!playing && index === doc.layers.length - 1"))
        self.assertTrue(page.evaluate("localFiles.has(doc.base)"))
        self.assertEqual(page.evaluate("document.querySelector('#stage').toDataURL()"), before)
        page.click("#play")
        page.wait_for_function("document.querySelector('#time').valueAsNumber > 0")
        self.action(page, "resume", "復元しました")
        self.assertFalse(page.evaluate("playing"))
        self.assertEqual(page.input_value("#time"), "0")

    def test_latest_handoff_preserves_mix_and_original_snapshot(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        width = 500
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680},
                  "glyphs": {"0041": {"width": width, "contours": []}}}
        ))
        url = self.url + "?project=13&mode=mix"
        page.goto(url)
        page.wait_for_function("savedShapes.has('A')")
        page.click("#noto")
        page.fill("#copy", "ABC 作品")
        page.click("#addRule")
        self.action(page, "persist", "保存しました")
        width = 830
        page.goto(url + "&outlines=latest")
        page.wait_for_function("savedShapes.get('A')?.width === 830")
        self.assertTrue(page.is_checked("#outlines"))
        self.assertEqual(page.input_value("#copy"), "ABC 作品")
        self.assertEqual(page.evaluate("doc.rules.length"), 1)
        page.goto(url)
        page.wait_for_function("savedShapes.get('A')?.width === 500")
        self.assertFalse(page.is_checked("#outlines"))

    def test_unsaved_warning_tracks_edits_undo_and_pending_writes(self):
        page = self.tab()

        def check_dirty(expected):
            self.assertEqual(page.is_visible("#unsaved"), expected)
            self.assertEqual(page.evaluate("""() => !window.dispatchEvent(
                new Event("beforeunload", {cancelable: true}))"""), expected)

        check_dirty(False)
        page.click("#addRule")
        check_dirty(True)
        page.click("#undo")
        check_dirty(False)
        page.fill("#copy", "初稿")
        check_dirty(True)
        self.action(page, "persist", "保存しました")
        check_dirty(False)
        page.evaluate("""() => {
          const write = workspace;
          const delay = new Promise(resolve => {window.finishWrite = resolve});
          workspace = async (...args) => {await delay; return write(...args)};
        }""")
        page.click("#persist")
        check_dirty(True)
        page.fill("#copy", "次の版")
        page.evaluate("finishWrite()")
        page.locator("#notice").filter(has_text="その後の編集は未保存").wait_for()
        check_dirty(True)
        self.assertEqual(page.evaluate("async () => (await workspace()).doc.text"), "初稿")
        self.action(page, "persist", "保存しました")
        check_dirty(False)

    def test_outline_changes_compare_geometry_against_saved_revision(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        point = {"x": 20, "y": 40, "id": "initial"}
        glyph = {"width": 500, "contours": [{"points": [point], "closed": True}]}
        glyphs = {"0041": glyph}
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680}, "glyphs": glyphs}
        ))
        page.goto(self.url + "?project=15&mode=mix")
        page.wait_for_function("savedShapes.has('A')")

        def refresh(dirty):
            page.evaluate("reloadGlyphs()")
            self.assertEqual(page.is_visible("#unsaved"), dirty)

        self.assertFalse(page.is_visible("#unsaved"))
        self.action(page, "persist", "保存しました")
        point["id"] = "new"
        refresh(False)
        point["x"] = 25
        refresh(True)
        self.assertIn("A", page.inner_text("#outlineChanges"))
        point["x"] = 20
        refresh(False)
        glyph["width"] = 601
        refresh(True)
        self.action(page, "persist", "保存しました")
        refresh(False)
        glyphs["0042"] = glyphs.pop("0041")
        refresh(True)
        self.assertIn("2 字", page.inner_text("#outlineChanges"))
        self.action(page, "resume", "復元しました")
        self.assertFalse(page.is_visible("#unsaved"))

    def test_partial_refresh_keeps_missing_and_unselected_glyphs(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        widths = {"0041": 500, "0042": 600, "0043": 700}
        metrics = {"units_per_em": 1000, "cap_height": 680}
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": metrics, "glyphs": {
                k: {"width": v, "contours": []} for k, v in widths.items()
            }}
        ))
        page.goto(self.url + "?project=44&mode=mix")
        page.wait_for_function("savedShapes.size === 3")
        page.click("#addRule")
        original = page.evaluate("snapshot()")
        self.action(page, "persist", "保存しました")
        widths.clear()
        widths.update({"0041": 810, "0043": 830, "0044": 840})
        page.click("#partialOutlines summary")
        page.fill("#outlineChars", "ABAD")
        page.click("#refreshSelected")
        page.wait_for_function("savedShapes.has('D')")
        read = "Array.from(savedShapes.values(), s => s.width)"
        self.assertEqual(page.evaluate(read), [810, 600, 700, 840])
        self.assertEqual(page.evaluate("snapshot()"), original)
        self.assertTrue(page.is_visible("#unsaved"))
        self.action(page, "persist", "保存しました")
        page.reload()
        page.wait_for_function("savedShapes.has('D')")
        self.assertEqual(page.evaluate(read), [810, 600, 700, 840])
        metrics["units_per_em"] = 2048
        page.click("#partialOutlines summary")
        page.fill("#outlineChars", "C")
        page.click("#refreshSelected")
        page.get_by_text("基準サイズが異なる", exact=False).wait_for()
        self.assertEqual(page.evaluate(read), [810, 600, 700, 840])

    def test_outline_undo_redo_preserves_layer_edits(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        widths = {"0041": 500, "0042": 600}
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680},
                  "glyphs": {k: {"width": v, "contours": []} for k, v in widths.items()}}
        ))
        page.goto(self.url + "?project=12&mode=mix")
        page.wait_for_function("savedShapes.size === 2")
        self.action(page, "persist", "保存しました")
        page.evaluate("reloadGlyphs()")
        self.assertTrue(page.is_disabled("#undoOutlines"))
        widths.update({"0041": 720, "0042": 840})
        page.click("#partialOutlines summary")
        page.fill("#outlineChars", "A")
        page.click("#refreshSelected")
        page.wait_for_function("savedShapes.get('A').width === 720")
        page.evaluate("reloadGlyphs()")
        page.click("#switchMode")
        page.click("#clone")
        page.click("#addRule")
        edited = page.evaluate("snapshot()")
        read = "Array.from(savedShapes.values(), s => s.width)"
        page.click("#undoOutlines")
        self.assertEqual(page.evaluate(read), [720, 600])
        page.click("#undoOutlines")
        self.assertEqual(page.evaluate(read), [500, 600])
        self.assertTrue(page.is_hidden("#outlineChanges"))
        self.assertTrue(page.is_visible("#unsaved"))
        page.click("#redoOutlines")
        self.assertEqual(page.evaluate(read), [720, 600])
        self.assertEqual(page.evaluate("snapshot()"), edited)
        widths["0041"] = 950
        page.evaluate("reloadGlyphs()")
        self.assertTrue(page.is_disabled("#redoOutlines"))
        self.action(page, "resume", "復元しました")
        self.assertTrue(page.is_disabled("#undoOutlines"))
        self.assertEqual(page.evaluate(read), [500, 600])

    def test_rule_priority_and_saved_outline_counts(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680},
                  "glyphs": {"0041": {"width": 600, "contours": []}}}
        ))
        page.goto(self.url + "?project=41&mode=mix")
        page.wait_for_function("savedShapes.has('A')")
        page.fill("#copy", "AB1")
        for font in ("Mono", "Serif"):
            page.click("#addRule")
            page.locator('#rules [aria-label="書体"]').last.select_option(font)
            page.locator("#rules input[type=range]").last.press("End")
        page.locator('#rules [aria-label="対象"]').last.select_option("latin")
        counts = page.locator(".rule-count")
        self.assertIn("選択 3/3 字 ・ 最終適用 1 字", counts.first.inner_text())
        self.assertIn("最終適用 1 字", counts.last.inner_text())
        self.assertIn("別書体 2 字 ・ 保存字形 1 字", page.inner_text("#count"))
        page.get_by_role("button", name="ルール2を上へ").click()
        self.assertIn("最終適用 0 字", counts.first.inner_text())
        self.assertIn("最終適用 2 字", counts.last.inner_text())
        self.assertIn("B → Mono（ルール 2）", page.text_content("#mapping"))
        page.click("#undo")
        self.assertIn("B → Serif（ルール 2）", page.text_content("#mapping"))
        page.click("#redo")
        self.action(page, "persist", "保存しました")
        page.reload()
        page.wait_for_function("loadedRevision === 1")
        self.assertIn("最終適用 2 字", counts.last.inner_text())
        page.uncheck("#outlines")
        self.assertIn("最終適用 3 字", counts.last.inner_text())

    def test_range_rule_on_repeated_text_survives_restore(self):
        page = self.tab()
        page.click("#noto")
        page.fill("#copy", "ABC ABC")
        page.locator("#copy").evaluate("input => input.setSelectionRange(4,7)")
        page.click("#rangeRule")
        self.assertEqual(page.input_value('[aria-label="開始位置"]'), "5")
        self.assertEqual(page.input_value('[aria-label="終了位置（0 は末尾）"]'), "7")
        page.select_option('[aria-label="書体"]', "Mono")
        self.action(page, "persist", "保存しました")
        page.reload()
        self.action(page, "resume", "復元しました")
        self.assertEqual(page.evaluate("compose(doc).chars.map(c=>c.font)"),
                         ["Noto Sans JP"] * 4 + ["Mono"] * 3)
        page.fill('[aria-label="開始位置"]', "6")
        page.locator('[aria-label="開始位置"]').blur()
        self.assertIn("最終適用 2 字", page.inner_text(".rule-count"))
        page.click("#undo")
        self.assertIn("最終適用 3 字", page.inner_text(".rule-count"))

    def test_override_outline_at_one_occurrence_only(self):
        page = self.context.new_page()
        page.set_default_timeout(5000)
        page.route("**/api/glyphs/saved/outlines?*", lambda route: route.fulfill(
            json={"metrics": {"units_per_em": 1000, "cap_height": 680},
                  "glyphs": {"0041": {"width": 500, "contours": []}}}
        ))
        page.goto(self.url + "?project=51&mode=mix")
        page.wait_for_function("savedShapes.has('A')")
        page.fill("#copy", "AA")
        page.locator("#copy").evaluate("el => el.setSelectionRange(1,2)")
        page.click("#rangeRule")
        page.select_option('[aria-label="書体"]', "Mono")
        canvas = "document.querySelector('#stage').toDataURL()"
        original = page.evaluate(canvas)
        option = page.get_by_label("保存字形よりこの書体を優先")
        option.check()
        mixed = page.evaluate(canvas)
        self.assertNotEqual(original, mixed)
        self.assertEqual(page.text_content("#mapping"), "A → 保存字形　A → Mono（ルール 1）")
        self.assertIn("最終適用 1 字", page.inner_text(".rule-count"))
        page.click("#undo")
        self.assertEqual(page.evaluate(canvas), original)
        page.click("#redo")
        self.action(page, "persist", "保存しました")
        page.reload()
        page.wait_for_function("loadedRevision === 1")
        self.assertTrue(option.is_checked())
        self.assertEqual(page.evaluate(canvas), mixed)
        page.click("#switchMode")
        self.assertIn("保存字形 1 字", page.inner_text("#count"))
        page.click("#switchMode")
        option.uncheck()
        self.assertEqual(page.evaluate(canvas), original)
        self.assertTrue(page.evaluate("savedShapes.has('A')"))
