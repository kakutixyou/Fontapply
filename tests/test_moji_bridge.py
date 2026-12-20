"""Run with python -m unittest discover -s tests -p test_moji_bridge.py."""
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from python_backend import main
from python_backend.api import routes_font_generator as outlines, routes_projects


class MojiIntegration(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        for module in (main, outlines, routes_projects):
            stack.enter_context(patch.object(module, "DB_PATH", root / "db.sqlite"))
        stack.enter_context(patch.object(main, "MIGRATIONS_DIR", root / "migrations"))
        self.client = stack.enter_context(TestClient(main.app))

    def test_serves_editor(self):
        r = self.client.get("/moji/?project=0&mode=mix")
        self.assertEqual(r.status_code, 200)
        self.assertIn('id="switchMode"', r.text)
        for script in ("engine", "studio", "bridge"):
            self.assertEqual(self.client.get(f"/moji/{script}.js").status_code, 200)

    def test_saved_only_and_project_isolation(self):
        project = self.client.post("/projects", json={"name": "Mixed"}).json()["id"]
        url = "/api/glyphs/saved/outlines"
        params = {"project_id": project}
        self.assertEqual(self.client.get(url, params=params).json()["glyphs"], {})
        glyph = {"unicode": "0041", "char": "A", "width": 715, "contours": []}
        response = self.client.put("/api/glyphs/0041", params=params, json=glyph)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.get(url).json()["glyphs"], {})
        data = self.client.get(url, params=params).json()
        self.assertEqual(list(data["glyphs"]), ["0041"])
        self.assertEqual(data["glyphs"]["0041"]["width"], 715)
        self.assertEqual(data["metrics"]["units_per_em"], 1000)
        self.assertEqual(self.client.get(url+"?project_id=9999").status_code, 404)
        self.assertEqual(self.client.get(url+"?project_id=-1").status_code, 422)
