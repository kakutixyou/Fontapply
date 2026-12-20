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

    def test_free_layout(self):
        page = self.tab()
        for _ in range(2):
            page.get_by_text("＋ ノード追加", exact=True).click()
        original = page.evaluate("$('stage').toDataURL()")
        page.get_by_text("自由配置", exact=True).click()
        grip = page.locator(".grip").first
        page.locator(".wires").scroll_into_view_if_needed()
        box = grip.bounding_box()
        x, y = box["x"]+40, box["y"]+15
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+20, y+50, steps=5)
        page.mouse.up()
        grip.press("Shift+ArrowRight")
        pos = "doc.layers[index].graph.nodes[0].pos"
        self.assertEqual(page.evaluate(pos), [44, 118])
        self.assertTrue(page.evaluate("$('stage').toDataURL()") == original)
        page.drag_and_drop('[data-from="0"]', '[data-to="2"]')
        self.assertEqual(page.input_value('[aria-label="入力元 2"]'), "0")
        self.action(page, "persist", "保存しました")
        page.get_by_text("整列", exact=True).click()
        self.assertIsNone(page.evaluate(pos))
        page.on("dialog", lambda dialog: dialog.accept())
        page.click("#resume")
        page.wait_for_function(pos + "?.[0] === 44")
        self.assertTrue(page.locator(".wires.free").is_visible())
        self.assertEqual(page.evaluate(pos), [44, 118])

    def test_copy_graph_batch(self):
        page = self.tab()
        page.select_option("#geometryKind", "ripple")
        page.get_by_text("＋ ノード追加", exact=True).click()
        page.get_by_text("自由配置", exact=True).click()
        before = page.evaluate("snapshot()")
        page.click("#graphCopy summary")
        self.assertTrue(page.is_disabled('#graphCopy input[value="3"]'))
        page.get_by_text("文字の層を選択", exact=True).click()
        page.click("#applyGraphCopy")
        copied = page.evaluate("snapshot()")
        self.assertTrue(page.evaluate("""() => {
          const [shadow, edge, fill, star] = doc.layers;
          return validate(doc) && shadow.graph.free && !star.graph &&
            shadow.graph.nodes[0] !== edge.graph.nodes[0] &&
            JSON.stringify(edge.graph) === JSON.stringify(fill.graph);
        }"""))
        page.click("#undo")
        self.assertEqual(page.evaluate("snapshot()"), before)
        page.click("#redo")
        self.assertEqual(page.evaluate("snapshot()"), copied)
        page.select_option("#geometryKind", "spin")
        page.get_by_text("＋ ノード追加", exact=True).click()
        page.click("#graphCopy summary")
        page.check('#graphCopy input[value="1"]')
        page.once("dialog", lambda dialog: dialog.dismiss())
        page.click("#applyGraphCopy")
        self.assertEqual(page.evaluate("doc.layers[1].graph.nodes.length"), 1)
        page.once("dialog", lambda dialog: dialog.accept())
        page.click("#applyGraphCopy")
        self.assertEqual(page.evaluate("doc.layers.map(l=>l.graph?.nodes.length || 0)"), [1,2,2,0])
        self.action(page, "persist", "保存しました")
        page.click("#undo")
        page.once("dialog", lambda dialog: dialog.accept())
        page.click("#resume")
        page.wait_for_function("doc.layers[1].graph.nodes.length === 2")
