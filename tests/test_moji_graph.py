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

    def test_drag_click_and_keyboard(self):
        page = self.tab()
        add = page.get_by_text("＋ ノード追加", exact=True)
        add.click()
        add.click()
        board = page.locator(".wires")
        board.scroll_into_view_if_needed()
        self.assertEqual(board.locator("path[data-live]").count(), 3)
        before = page.evaluate("snapshot()")
        page.drag_and_drop('[data-from="2"]', '[data-to="1"]')
        self.assertEqual(page.evaluate("snapshot()"), before)
        self.assertIn("循環", page.inner_text("#graphEditor [role=status]"))
        page.drag_and_drop('[data-from="0"]', '[data-to="2"]')
        self.assertEqual(page.input_value('[aria-label="入力元 2"]'), "0")
        self.assertEqual(board.locator("path[data-live]").count(), 2)
        page.click('[data-from="1"]')
        page.click('[data-to="3"]')
        self.assertEqual(page.input_value('[aria-label="ノード出力"]'), "1")
        page.press('[data-from="2"]', "Enter")
        page.press('[data-to="3"]', "Enter")
        self.assertEqual(page.input_value('[aria-label="ノード出力"]'), "2")
