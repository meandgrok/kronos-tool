"""Read-only helpers so a pocket rom can serve the shared colorpick lib
and show CLR CAT Saved colors without writing favorites.json.

Used by GET /mypi/libs/colorpick/... and GET /api/colorpick/favorites.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

SCHEMA = "dcc-clr-favorites.v1"
SKU = "CO.DCC-002-CLR"
PREFIX = "/mypi/libs/colorpick"
_PART = re.compile(r"[A-Za-z0-9 ._!-]+")
_MIME = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
}


def _read_kv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            s = line.split(" #", 1)[0].rstrip()
            if s and not s.startswith(("#", " ", "-")) and ":" in s:
                k, v = s.split(":", 1)
                out[k.strip()] = v.strip().strip("'\"")
    except OSError:
        pass
    return out


def colorpick_dir(start: Path | None = None) -> Path:
    env = os.environ.get("COLORPICK_DIR", "").strip()
    if env:
        return Path(os.path.expandvars(os.path.expanduser(env)))
    cur = (start or Path(__file__).resolve().parent).resolve()
    for p in [cur, *cur.parents]:
        yml = p / "mypi.yaml"
        if yml.is_file():
            root = _read_kv(yml).get("root", "")
            if root:
                base = Path(root)
                if not base.is_absolute():
                    base = p / root
                cand = (base / "libs" / "colorpick").resolve()
                if cand.is_dir():
                    return cand
        cand = p / ".mypi" / "libs" / "colorpick"
        if cand.is_dir():
            return cand.resolve()
    # this file lives in the lib when installed there
    here = Path(__file__).resolve().parent
    if (here / "colorpick.js").is_file():
        return here
    return Path()


def pocket_root(start: Path | None = None) -> Path | None:
    cur = (start or colorpick_dir()).resolve()
    for p in [cur, *cur.parents]:
        if (p / ".mypi").is_dir() and (p / "Maker_CC").is_dir():
            return p
    return None


def default_favorites_path(start: Path | None = None) -> Path:
    env = os.environ.get("COLORPICK_FAVS", "").strip() or os.environ.get("MIRA_CLR_FAVS", "").strip()
    if env:
        return Path(os.path.expandvars(os.path.expanduser(env)))
    root = pocket_root(start)
    if root:
        return root / "Maker_CC" / "CLR-CAT" / "prod" / "safe_box" / "favorites.json"
    return Path()


def empty_doc() -> dict[str, Any]:
    return {"schema": SCHEMA, "sku": SKU, "colors": []}


def read_clr_favorites(path: Path | None = None) -> dict[str, Any]:
    p = Path(path) if path is not None else default_favorites_path()
    try:
        doc = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return empty_doc()
    if not isinstance(doc, dict):
        return empty_doc()
    colors = doc.get("colors")
    if not isinstance(colors, list):
        colors = []
    return {"schema": SCHEMA, "sku": str(doc.get("sku") or SKU), "colors": colors}


def safe_colorpick_file(url_path: str, root: Path | None = None) -> Path | None:
    if url_path != PREFIX and not url_path.startswith(PREFIX + "/"):
        return None
    rel = url_path[len(PREFIX):].lstrip("/")
    if not rel:
        return None
    parts = rel.split("/")
    if not all(_PART.fullmatch(x) and x not in (".", "..") for x in parts):
        return None
    base = (root if root is not None else colorpick_dir()).resolve()
    try:
        target = base.joinpath(*parts).resolve()
        target.relative_to(base)
    except (OSError, ValueError):
        return None
    return target if target.is_file() else None


def mime_for(path: Path) -> str:
    return _MIME.get(path.suffix.lower(), "application/octet-stream")


def handle_get(url_path: str, root: Path | None = None) -> tuple[int, str, bytes] | None:
    """Return (code, ctype, body) for a /mypi/libs/colorpick/ GET, or None if the path is not ours."""
    if url_path != PREFIX and not url_path.startswith(PREFIX + "/"):
        return None
    f = safe_colorpick_file(url_path, root)
    if f is None:
        return 404, "text/plain; charset=utf-8", b"not found"
    return 200, mime_for(f), f.read_bytes()
