"""Serve-path tests for the shared colorpick host helper.

Uses a scratch favorites file only. Never opens a rom's book, profiles,
catalog, decks, or the live favorites.json for writing.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Allow this file to live in a rom's tests/ folder or beside colorpick_host.py.
def _lib_dir() -> Path:
    env = os.environ.get("COLORPICK_DIR", "").strip()
    if env:
        return Path(env)
    for p in [HERE, *HERE.parents]:
        cand = p / ".mypi" / "libs" / "colorpick"
        if (cand / "colorpick_host.py").is_file():
            return cand
        if (p / "colorpick_host.py").is_file() and (p / "colorpick.js").is_file():
            return p
    bundled = HERE.parent / "vendor" / "colorpick"
    if (bundled / "colorpick_host.py").is_file():
        return bundled
    raise RuntimeError("colorpick lib not found")


LIB = _lib_dir()
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))
import colorpick_host as CPH  # noqa: E402


class HostTests(unittest.TestCase):
    def test_colorpick_dir_from_other_cwd(self) -> None:
        import os
        here = Path.cwd()
        try:
            os.chdir(tempfile.gettempdir())
            d = CPH.colorpick_dir(LIB)
            self.assertTrue((d / "colorpick.js").is_file(), d)
        finally:
            os.chdir(here)

    def test_serves_library_files(self) -> None:
        hit = CPH.handle_get("/mypi/libs/colorpick/colorpick.js", LIB)
        self.assertIsNotNone(hit)
        code, ctype, body = hit
        self.assertEqual(code, 200)
        self.assertIn("javascript", ctype)
        self.assertIn(b"ColorPick", body)
        hit = CPH.handle_get("/mypi/libs/colorpick/colorpick.css", LIB)
        self.assertEqual(hit[0], 200)
        self.assertIn(b"--dex-", hit[2])
        hit = CPH.handle_get("/mypi/libs/colorpick/colorpick-bind.js", LIB)
        self.assertEqual(hit[0], 200)
        self.assertIn(b"wireInput", hit[2])

    def test_rejects_traversal_and_unknown(self) -> None:
        self.assertIsNone(CPH.handle_get("/rom/app.js", LIB))
        self.assertEqual(CPH.handle_get("/mypi/libs/colorpick/../colorpick.js", LIB)[0], 404)
        self.assertEqual(CPH.handle_get("/mypi/libs/colorpick/nope.js", LIB)[0], 404)
        self.assertIsNone(CPH.safe_colorpick_file("/mypi/libs/colorpick/../../secret.txt", LIB))

    def test_favorites_scratch_readonly(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            fav = Path(td) / "favorites.json"
            fav.write_text(
                json.dumps({"schema": "dcc-clr-favorites.v1", "sku": "CO.DCC-002-CLR", "colors": [{"hex": "#c4552a", "name": "ember"}]}),
                encoding="utf-8",
            )
            before = fav.read_bytes()
            doc = CPH.read_clr_favorites(fav)
            self.assertEqual(doc["colors"][0]["hex"], "#c4552a")
            self.assertEqual(fav.read_bytes(), before)

    def test_http_serve(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            fav = Path(td) / "favorites.json"
            fav.write_text(json.dumps({"schema": "dcc-clr-favorites.v1", "sku": "x", "colors": []}), encoding="utf-8")

            class H(BaseHTTPRequestHandler):
                def log_message(self, *args) -> None:
                    return

                def do_GET(self) -> None:
                    from urllib.parse import urlparse
                    path = urlparse(self.path).path
                    if path == "/api/colorpick/favorites":
                        raw = json.dumps({"ok": True, **CPH.read_clr_favorites(fav)}).encode()
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(raw)))
                        self.end_headers()
                        self.wfile.write(raw)
                        return
                    hit = CPH.handle_get(path, LIB)
                    if hit is None:
                        self.send_error(404)
                        return
                    code, ctype, body = hit
                    self.send_response(code)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)

            httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                import urllib.request
                base = f"http://127.0.0.1:{httpd.server_address[1]}"
                with urllib.request.urlopen(base + "/mypi/libs/colorpick/colorpick.js") as r:
                    self.assertEqual(r.status, 200)
                    self.assertIn(b"ColorPick", r.read())
                with urllib.request.urlopen(base + "/api/colorpick/favorites") as r:
                    self.assertEqual(r.status, 200)
                    self.assertTrue(json.loads(r.read().decode())["ok"])
                try:
                    urllib.request.urlopen(base + "/mypi/libs/colorpick/../../colorpick.js")
                    self.fail("traversal should 404")
                except Exception as exc:
                    self.assertIn("404", str(exc))
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
