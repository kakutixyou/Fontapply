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
