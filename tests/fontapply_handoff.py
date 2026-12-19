"""Run from the repository root with python -m tests.fontapply_handoff."""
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

from python_backend import main
from python_backend.api import routes_font_generator, routes_projects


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
            page.get_by_text("最新の字形で開く").click()
        tab = popup.value
        tab.wait_for_function("savedShapes.has('A')")
        assert f"project={project}&" in tab.url
        shared = page.request.get(origin + "/api/glyphs/saved/outlines").json()
        assert shared["glyphs"] == {}
        tab.fill("#copy", "ABC東京")
        tab.click("#addRule")
        tab.click("#switchMode")
        tab.click("#persist")
        tab.wait_for_function("loadedRevision === 1")
        tab.close()
        with page.expect_popup() as popup:
            page.get_by_text("混植を編集・作品を再開").click()
        tab = popup.value
        tab.wait_for_function("loadedRevision === 1")
        assert tab.input_value("#copy") == "ABC東京"
        assert tab.evaluate("doc.rules.length === 1 && savedShapes.has('A')")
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
