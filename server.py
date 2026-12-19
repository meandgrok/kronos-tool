#!/usr/bin/env python3
"""KRONOS · kronos.abj · paper day book (built as ABUJO).

Book file: book/abujo.json (schema kronos-abujo.v1).

lists[]:     id, name, scope (global|daily)
tag_colors: { tag name: "#RRGGBB" }
tasks[]:     id, title, list_id, date (YYYY-MM-DD|null), priority
             (none|low|medium|high), categories[], done, done_on, created,
             briefing|omitted (plain text, max 4000, line breaks kept),
             repeat|omitted { every: day|week|month|year, interval, until, done_on[] }
A PUT to /api/book replaces the whole book; normalize does not merge with the
file on disk. Optional fields (briefing, repeat) are kept only when present
and non-empty in the request. A task sent without briefing is stored without one.
trackers[]:  id, name, goal, month (YYYY-MM), marks[] (dates in that month)

The tag "repeat" marks a recurring task. A repeat object is one series an agent
can edit; the calendar expands it. Copies of a task that only wear the tag stay
as separate dated items.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import sys
import threading
from datetime import date
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent

# Looked up in order: DECK_BUILTIN_SKINS, a parent .mypi/skins folder (Surface layout),
# Maker_CC/ROM_DECK/skins above the app (the Pocket ROM collection), then the bundled
# vendor/skins copy (standalone checkout). Nothing writes a .mypi/ folder.
def _skins_dir(start: Path) -> Path:
    env = os.environ.get("DECK_BUILTIN_SKINS", "").strip()
    if env:
        return Path(os.path.expandvars(os.path.expanduser(env)))
    for p in [start, *start.resolve().parents]:
        cand = p / ".mypi" / "skins"
        if (cand / "dsc_serve.py").is_file():
            return cand
    for p in [start, *start.resolve().parents]:
        cand = p / "Maker_CC" / "ROM_DECK" / "skins"
        if (cand / "dsc_serve.py").is_file():
            return cand
    bundled = start / "vendor" / "skins"
    if (bundled / "dsc_serve.py").is_file():
        return bundled
    return Path()


_SK = _skins_dir(ROOT)
if _SK.is_dir() and str(_SK) not in sys.path:
    sys.path.insert(0, str(_SK))
try:
    import dsc_serve as _dsc_serve
except ImportError:
    _dsc_serve = None

WWW = ROOT / "rom"
BOOK_DIR = ROOT / "book"
BOOK = BOOK_DIR / "abujo.json"
HOST = os.environ.get("ABUJO_HOST", "127.0.0.1")
PORT = int(os.environ.get("ABUJO_PORT", "43350"))
SKU = "kronos.abj"

# Looked up in order: COLORPICK_DIR, a parent .mypi/libs/colorpick folder (Surface
# layout, read only), then the bundled vendor/colorpick copy (standalone checkout).
# Nothing writes a .mypi/ folder.
def _colorpick_lib(start: Path) -> Path:
    env = os.environ.get("COLORPICK_DIR", "").strip()
    if env:
        return Path(os.path.expandvars(os.path.expanduser(env)))
    for p in [start, *start.resolve().parents]:
        cand = p / ".mypi" / "libs" / "colorpick"
        if (cand / "colorpick_host.py").is_file():
            return cand
    bundled = start / "vendor" / "colorpick"
    if (bundled / "colorpick_host.py").is_file():
        return bundled
    return Path()


_CP_LIB = _colorpick_lib(Path(__file__).resolve().parent)
if _CP_LIB.is_dir() and str(_CP_LIB) not in sys.path:
    sys.path.insert(0, str(_CP_LIB))
try:
    import colorpick_host as _colorpick_host
except ImportError:
    _colorpick_host = None
SCHEMA = "kronos-abujo.v1"
_lock = threading.Lock()

# LOOKS 20261112: the chosen skin lives beside the book, never inside it.
LOOK = ROOT / "look.json"
SKINS = ("notebook", "detective")
# Optional morning exhibit pictures, served read-only for the Case of the day card.
# Off unless ABUJO_EXHIBITS points at a folder of EXHIBIT-<YYYY-MM-DD>_morning.jpg files;
# the card hides itself when there is no picture for the day.
EXHIBITS = Path(os.environ.get("ABUJO_EXHIBITS") or (ROOT / "exhibits"))

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
PRIORITIES = ("none", "low", "medium", "high")
BRIEFING_LIMIT = 4000
SCOPES = ("global", "daily")
EVERY = ("day", "week", "month", "year")
HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def today() -> str:
    return date.today().isoformat()


def empty_doc() -> dict[str, Any]:
    return {
        "schema": SCHEMA,
        "sku": SKU,
        "lists": [
            {"id": "inbox", "name": "Inbox", "scope": "global"},
            {"id": "today", "name": "Today", "scope": "daily"},
        ],
        "tasks": [],
        "trackers": [],
        "tag_colors": {},
    }


def _id(raw: Any) -> str:
    s = str(raw or "").strip()
    if ID_RE.match(s):
        return s
    return secrets.token_hex(4)


def _text(raw: Any, limit: int) -> str:
    return str(raw or "").strip()[:limit]


def _briefing(raw: Any) -> str:
    s = str(raw or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    return s[:BRIEFING_LIMIT]


def _date(raw: Any) -> str | None:
    s = str(raw or "").strip()
    if not DATE_RE.match(s):
        return None
    try:
        date.fromisoformat(s)
    except ValueError:
        return None
    return s


def _month(raw: Any) -> str | None:
    s = str(raw or "").strip()
    if not MONTH_RE.match(s):
        return None
    try:
        date.fromisoformat(s + "-01")
    except ValueError:
        return None
    return s


def _tags(raw: Any) -> list[str]:
    if isinstance(raw, str):
        parts = raw.split(",")
    elif isinstance(raw, list):
        parts = raw
    else:
        parts = []
    out: list[str] = []
    for p in parts:
        t = str(p).strip()
        if t and t not in out:
            out.append(t[:40])
    return out[:12]


def _priority(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    return s if s in PRIORITIES else "none"


def _scope(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    return s if s in SCOPES else "global"


def _wears_repeat(tags: list[str]) -> bool:
    return any(t.lower() == "repeat" for t in tags)


def _repeat(raw: Any, anchor: str | None) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or not anchor:
        return None
    every = str(raw.get("every") or "").strip().lower()
    if every not in EVERY:
        return None
    try:
        interval = int(raw.get("interval") or 1)
    except (TypeError, ValueError):
        interval = 1
    interval = max(1, min(99, interval))
    until = _date(raw.get("until"))
    if until and until < anchor:
        until = None
    done_on: list[str] = []
    raw_done = raw.get("done_on")
    if isinstance(raw_done, list):
        for mark in raw_done:
            day = _date(mark)
            if day and day not in done_on:
                done_on.append(day)
    done_on.sort()
    return {"every": every, "interval": interval, "until": until, "done_on": done_on}


def _tag_colors(raw: Any) -> dict[str, str]:
    out: dict[str, str] = {}
    if not isinstance(raw, dict):
        return out
    for key, value in raw.items():
        name = _text(key, 40)
        color = str(value or "").strip()
        if name and HEX_RE.match(color):
            out[name] = color.upper()
        if len(out) >= 40:
            break
    return out


def normalize(body: Any) -> dict[str, Any]:
    src = body if isinstance(body, dict) else {}
    lists: list[dict[str, Any]] = []
    seen: set[str] = set()
    raw_lists = src.get("lists")
    if not isinstance(raw_lists, list):
        raw_lists = []
    for item in raw_lists:
        if not isinstance(item, dict):
            continue
        name = _text(item.get("name"), 64)
        if not name:
            continue
        lid = _id(item.get("id"))
        if lid in seen:
            continue
        seen.add(lid)
        lists.append({"id": lid, "name": name, "scope": _scope(item.get("scope"))})
    if not lists:
        lists = empty_doc()["lists"]

    ids = {item["id"] for item in lists}
    fallback = lists[0]["id"]
    tasks: list[dict[str, Any]] = []
    task_ids: set[str] = set()
    raw_tasks = src.get("tasks")
    if not isinstance(raw_tasks, list):
        raw_tasks = []
    for item in raw_tasks:
        if not isinstance(item, dict):
            continue
        title = _text(item.get("title"), 200)
        if not title:
            continue
        tid = _id(item.get("id"))
        if tid in task_ids:
            continue
        task_ids.add(tid)
        list_id = str(item.get("list_id") or "").strip()
        if list_id not in ids:
            list_id = fallback
        when = _date(item.get("date"))
        done = bool(item.get("done"))
        done_on = _date(item.get("done_on")) if done else None
        if done and not done_on:
            done_on = when or today()
        created = _date(item.get("created")) or today()
        rule = _repeat(item.get("repeat"), when)
        categories = _tags(item.get("categories"))
        if rule and not _wears_repeat(categories) and len(categories) < 12:
            categories.append("repeat")
        stored = {
            "id": tid,
            "title": title,
            "list_id": list_id,
            "date": when,
            "priority": _priority(item.get("priority")),
            "categories": categories,
            "done": done,
            "done_on": done_on,
            "created": created,
        }
        briefing = _briefing(item.get("briefing"))
        if briefing:
            stored["briefing"] = briefing
        if rule:
            stored["repeat"] = rule
        tasks.append(stored)

    trackers: list[dict[str, Any]] = []
    tracker_ids: set[str] = set()
    raw_trackers = src.get("trackers")
    if not isinstance(raw_trackers, list):
        raw_trackers = []
    for item in raw_trackers:
        if not isinstance(item, dict):
            continue
        name = _text(item.get("name"), 64)
        month = _month(item.get("month"))
        if not name or not month:
            continue
        gid = _id(item.get("id"))
        if gid in tracker_ids:
            continue
        tracker_ids.add(gid)
        marks: list[str] = []
        raw_marks = item.get("marks")
        if isinstance(raw_marks, list):
            for mark in raw_marks:
                day = _date(mark)
                if day and day.startswith(month) and day not in marks:
                    marks.append(day)
        marks.sort()
        trackers.append(
            {
                "id": gid,
                "name": name,
                "goal": _text(item.get("goal"), 240),
                "month": month,
                "marks": marks,
            }
        )

    return {
        "schema": SCHEMA,
        "sku": SKU,
        "lists": lists,
        "tasks": tasks,
        "trackers": trackers,
        "tag_colors": _tag_colors(src.get("tag_colors")),
    }


def load_book() -> dict[str, Any]:
    if not BOOK.is_file():
        return empty_doc()
    try:
        doc = json.loads(BOOK.read_text(encoding="utf-8"))
    except Exception:
        return empty_doc()
    return normalize(doc)


def save_book(doc: dict[str, Any]) -> dict[str, Any]:
    out = normalize(doc)
    BOOK_DIR.mkdir(parents=True, exist_ok=True)
    BOOK.write_text(
        json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return out


def load_look() -> dict[str, Any]:
    try:
        raw = json.loads(LOOK.read_text(encoding="utf-8"))
    except Exception:
        raw = {}
    skin = str((raw or {}).get("skin") or "") if isinstance(raw, dict) else ""
    return {"skin": skin if skin in SKINS else SKINS[0]}


def save_look(body: Any) -> dict[str, Any]:
    skin = str((body or {}).get("skin") or "") if isinstance(body, dict) else ""
    out = {"skin": skin if skin in SKINS else SKINS[0]}
    LOOK.write_text(json.dumps(out) + "\n", encoding="utf-8")
    return out


def exhibit_file(day: str | None) -> Path | None:
    day = _date(day) if day else today()
    if not day:
        return None
    path = EXHIBITS / f"EXHIBIT-{day}_morning.jpg"
    return path if path.is_file() else None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WWW), **kwargs)

    def end_headers(self) -> None:
        # SAVE_FIX 20261015: never let a window keep running a stale cached page.
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _json(self, code: int, obj: Any) -> None:
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> Any:
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return {}
        body = self.rfile.read(n)
        return json.loads(body.decode("utf-8"))

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if _dsc_serve is not None and path.startswith("/skins/") and _dsc_serve.try_serve(self, path, start=_SK):
            return
        if path == "/api/health":
            self._json(200, {"ok": True, "sku": SKU, "service": "abujo"})
            return
        if _colorpick_host is not None:
            hit = _colorpick_host.handle_get(path)
            if hit is not None:
                code, ctype, body = hit
                if code != 200:
                    self.send_error(code)
                    return
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "public, max-age=60")
                self.end_headers()
                self.wfile.write(body)
                return
            if path == "/api/colorpick/favorites":
                self._json(200, {"ok": True, **_colorpick_host.read_clr_favorites()})
                return
        if path == "/api/book":
            with _lock:
                self._json(200, load_book())
            return
        if path == "/api/skin":
            self._json(200, load_look())
            return
        if path == "/api/exhibit":
            q = parse_qs(urlparse(self.path).query)
            found = exhibit_file((q.get("date") or [""])[0])
            if not found:
                self.send_error(404)
                return
            try:
                raw = found.read_bytes()
            except OSError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
            return
        super().do_GET()

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/skin":
            try:
                body = self._read_json()
            except Exception:
                self._json(400, {"ok": False, "error": "bad json"})
                return
            self._json(200, save_look(body))
            return
        if path != "/api/book":
            self.send_error(404)
            return
        try:
            body = self._read_json()
        except Exception:
            self._json(400, {"ok": False, "error": "bad json"})
            return
        if not isinstance(body, dict):
            self._json(400, {"ok": False, "error": "book must be an object"})
            return
        with _lock:
            saved = save_book(body)
        self._json(200, saved)


def main() -> None:
    BOOK_DIR.mkdir(parents=True, exist_ok=True)
    if not BOOK.is_file():
        with _lock:
            save_book(empty_doc())
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"KRONOS · {SKU} · http://{HOST}:{PORT}/")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
