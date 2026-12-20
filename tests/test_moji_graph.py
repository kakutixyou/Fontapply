import unittest
from tests import test_moji_storage as storage


@unittest.skipUnless(storage.sync_playwright, "Requires Playwright")
class GraphTests(unittest.TestCase):
    setUp = storage.StorageTests.setUp
    tab = storage.StorageTests.tab
    action = storage.StorageTests.action

    def test_route_pixels_and_restore(self):
        page = self.tab()
        pixels = lambda: page.evaluate("$('stage').toDataURL()")
        initial = pixels()
        add = page.get_by_text("＋ ノード追加", exact=True)
        add.click()
        moved = pixels()
        self.assertTrue(initial != moved)
        page.select_option("#geometryKind", "rotate")
        add.click()
        rotated = pixels()
        self.assertTrue(moved != rotated)
        self.assertEqual(page.locator('[aria-label="入力元 1"] option').count(), 1)
        page.select_option('[aria-label="入力元 2"]', "0")
        self.assertTrue(rotated != pixels())
        page.select_option('[aria-label="入力元 1"]', "2")
        page.select_option('[aria-label="ノード出力"]', "1")
        reversed_order = pixels()
        self.assertTrue(reversed_order != rotated)
        self.action(page, "persist", "保存しました")
        page.select_option('[aria-label="ノード出力"]', "0")
        self.assertTrue(initial == pixels())
        page.on("dialog", lambda dialog: dialog.accept())
        page.click("#resume")
        page.wait_for_function("doc.layers[index].graph.output === 1")
        self.assertTrue(reversed_order == pixels())
        page.locator("#graphEditor article button").last.click()
        self.assertTrue(moved == pixels())
        page.click("#undo")
        self.assertTrue(reversed_order == pixels())
        self.assertFalse(page.evaluate("""() => {
          const bad = structuredClone(doc);
          bad.layers[index].graph.nodes[1].input = 1;
          return validate(bad);
        }"""))
