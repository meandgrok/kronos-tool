#!/usr/bin/env python3
"""Palette schema + JS conversion tests for .mypi/libs/colorpick."""
from __future__ import annotations

import json
import re
import subprocess
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
PAL = LIB / "palettes"
HEX = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
SCHEMA = "dcc-colorpick-palette.v1"
INDEX = "dcc-colorpick-index.v1"


class Palettes(unittest.TestCase):
    def test_index_and_packs(self):
        idx = json.loads((PAL / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(idx.get("schema"), INDEX)
        listed = idx.get("palettes") or []
        self.assertGreaterEqual(len(listed), 8)
        ids = []
        for entry in listed:
            path = PAL / entry["file"]
            self.assertTrue(path.is_file(), entry["file"])
            doc = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(doc.get("schema"), SCHEMA)
            self.assertEqual(doc.get("id"), entry["id"])
            self.assertTrue(doc.get("name"))
            self.assertTrue(doc.get("colors"))
            ids.append(doc["id"])
            seen = set()
            for c in doc["colors"]:
                self.assertTrue(c.get("name"))
                self.assertRegex(c.get("hex") or "", HEX)
                self.assertNotIn(c["name"], seen)
                seen.add(c["name"])
        self.assertEqual(len(ids), len(set(ids)))
        # every v1 pack file is in the index
        on_disk = {p.stem for p in PAL.glob("*.json") if p.name != "index.json"}
        self.assertEqual(set(ids), on_disk)


class Js(unittest.TestCase):
    def test_node_conversions_and_place(self):
        node = subprocess.run(
            ["node", str(HERE / "test_color.js")],
            cwd=str(LIB), capture_output=True, text=True, timeout=20,
        )
        self.assertEqual(node.returncode, 0, node.stdout + "\n" + node.stderr)
        self.assertIn("ok test_color.js", node.stdout)


if __name__ == "__main__":
    unittest.main()
