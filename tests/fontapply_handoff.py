"""Run from the repository root with python -m tests.fontapply_handoff."""
import base64
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles
from playwright.sync_api import sync_playwright
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import RecordingPen
from tests.test_moji_font import shape
from python_backend.services.moji_font import build_font

from python_backend import main
from python_backend.api import routes_font_generator, routes_projects


def export_png(tab, selector, name):
    with tab.expect_download() as result:
        tab.click(selector)
    assert result.value.suggested_filename == name
    data = result.value.path().read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    assert int.from_bytes(data[16:20], "big") == 1600
    assert int.from_bytes(data[20:24], "big") == 900
    return data


def verify(origin):
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page()
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        project = page.request.post(origin + "/projects", data={"name": "Test"}).json()["id"]
        page.goto(f"{origin}/#/projects/{project}")
        anchor = page.locator('circle[aria-label^="Anchor"]').first
        anchor.wait_for()
        requests = []
        page.on("request", lambda req: requests.append(req.url)
                if "/api/glyphs/" in req.url else None)
        # The retry and fallback buttons must never fetch a shared glyph.
        page.route("**/api/glyphs/0042*", lambda route: route.fulfill(status=503), times=1)
        page.locator('button[data-unicode="0042"]').first.click()
        page.get_by_role("button", name="Retry").click()
        anchor.wait_for()
        page.route("**/api/glyphs/0043*", lambda route: route.fulfill(status=503), times=1)
        page.locator('button[data-unicode="0043"]').first.click()
        page.get_by_role("button", name="Go back to 'A'").click()
        anchor.wait_for()
        for code in ("0042", "0041"):
            with page.expect_response(lambda res: f"/api/glyphs/{code}" in res.url):
                page.locator(f'button[data-unicode="{code}"]').first.click()
            page.locator(f'button[data-unicode="{code}"][aria-pressed="true"]').first.wait_for()
            anchor.wait_for()
        assert requests and all(f"?project_id={project}" in url for url in requests), requests
        box = anchor.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 18, y + 16, steps=6)
        page.mouse.up()
        page.get_by_text("編集中の字形を保存すると", exact=False).wait_for()
        page.click(".top-bar-save-button")
        page.get_by_text("U+0041 を保存しました").wait_for()
        with page.expect_popup() as popup:
            page.get_by_role("link", name="最新の字形で開く", exact=True).click()
        tab = popup.value
        tab.wait_for_load_state("domcontentloaded")
        tab.wait_for_function("savedShapes.has('A')")
        assert f"project={project}&" in tab.url
        shared = page.request.get(origin + "/api/glyphs/saved/outlines").json()
        assert shared["glyphs"] == {}
        tab.fill("#copy", "AB")
        tab.set_input_files("#font", {
            "name": "test.ttf", "mimeType": "font/ttf",
            "buffer": build_font({"B": shape(1200)}, {}, "ttf"),
        })
        tab.wait_for_function("doc.base.startsWith('File ')")
        tab.click("#buildFont")
        assert tab.locator("#fontSources input").count() == 0
        assert tab.locator("#fontSources details p").all_text_contents() == ["A", "B"]
        data = page.request.get(origin + f"/api/glyphs/saved/outlines?project_id={project}").json()
        em = data["metrics"]["units_per_em"]
        edited = data["glyphs"]["0041"]
        point = edited["contours"][0]["points"][0]
        anchor = point.get("pos", point)
        expected = tuple(round(anchor[k] * 1000 / em) for k in ("x", "y"))
        for fmt in ("ttf", "otf"):
            tab.select_option("#fontFormat", fmt)
            with tab.expect_download(timeout=6000) as result:
                tab.click("#saveFont")
            with TTFont(result.value.path()) as output:
                cmap = output.getBestCmap()
                assert set(cmap) == {65, 66}
                assert output["hmtx"][cmap[66]][0] == 600
                assert output["hmtx"][cmap[65]][0] == round(edited["width"] * 1000 / em)
                pen = RecordingPen()
                output.getGlyphSet()[cmap[65]].draw(pen)
                assert expected in [pt for _, pts in pen.value for pt in pts], expected
                print(fmt, "edited A", expected, "B advance 600")
        tab.click("#closeFont")
        tab.fill("#copy", "ABC東京")
        tab.click("#addRule")
        assert tab.is_hidden("#layerPng")
        sample = export_png(tab, "#png", "moji-mix.png")
        tab.click("#switchMode")
        tab.click("#stack button:nth-child(2)")
        tab.wait_for_function("doc.layers[index].type === 'fill'")
        full = export_png(tab, "#png", "moji.png")
        assert full != sample
        before = tab.evaluate("snapshot()")
        layer = export_png(tab, "#layerPng", "moji-layer-3-fill.png")
        assert tab.evaluate("snapshot()") == before
        assert export_png(tab, "#png", "moji.png") == full
        assert tab.evaluate("""async encoded => {
          const image = new Image();
          image.src = "data:image/png;base64," + encoded;
          await image.decode();
          const c = document.createElement("canvas");
          c.width = image.width; c.height = image.height;
          const ctx = c.getContext("2d");
          ctx.drawImage(image, 0, 0);
          const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
          return pixels[3] === 0 && pixels.some((v,i) => i % 4 === 3 && v > 0);
        }""", base64.b64encode(layer).decode())
        tab.click("#persist")
        tab.wait_for_function("loadedRevision === 1")
        tab.close()
        with page.expect_popup() as popup:
            page.get_by_text("混植を編集・作品を再開").click()
        tab = popup.value
        tab.wait_for_load_state("domcontentloaded")
        tab.wait_for_function("loadedRevision === 1")
        assert tab.input_value("#copy") == "ABC東京"
        assert tab.evaluate("doc.rules.length === 1 && savedShapes.has('A')")
        tab.click("#switchMode")
        assert export_png(tab, "#png", "moji.png") == full
        assert export_png(tab, "#layerPng", "moji-layer-3-fill.png") == layer
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        root = Path(tmp)
        for module in (main, routes_projects, routes_font_generator):
            module.DB_PATH = root / "test.db"
        main.MIGRATIONS_DIR = root / "migrations"
        dist = root / "dist"
        subprocess.run(
            [shutil.which("npm"), "run", "build", "--", "--outDir", str(dist)],
            cwd="frontend", check=True,
            env=dict(os.environ, VITE_FONT_API_BASE_URL=origin, VITE_DESIGN_API_BASE_URL=origin),
        )
        main.app.mount("/", StaticFiles(directory=dist, html=True))
        server = uvicorn.Server(uvicorn.Config(main.app, log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.05)
            assert server.started
            verify(origin)
            print("Fontapply → Moji Studio OK")
        finally:
            server.should_exit = True
            thread.join(timeout=5)
