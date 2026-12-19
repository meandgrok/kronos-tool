"""Round-trip tests for the optional task briefing field.

Uses a scratch book file only. Never opens or writes the live ABUJO book.
"""
from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
import server  # noqa: E402


def _doc(tasks):
    return {
        "schema": server.SCHEMA,
        "sku": server.SKU,
        "lists": [
            {"id": "inbox", "name": "Inbox", "scope": "global"},
            {"id": "today", "name": "Today", "scope": "daily"},
        ],
        "tasks": tasks,
        "trackers": [],
        "tag_colors": {"three": "#8C2F2F"},
    }


class BriefingBookTests(unittest.TestCase):
    def setUp(self) -> None:
        self._td = tempfile.TemporaryDirectory()
        self.td = Path(self._td.name)
        self._old_dir = server.BOOK_DIR
        self._old_book = server.BOOK
        server.BOOK_DIR = self.td
        server.BOOK = self.td / "abujo.json"

    def tearDown(self) -> None:
        server.BOOK_DIR = self._old_dir
        server.BOOK = self._old_book
        self._td.cleanup()

    def test_round_trip_with_briefing(self) -> None:
        body = (
            "The greenhouse window was left unlatched.\n"
            "Walk the east aisle. Count the trays.\n"
            "Do not spook the night shift."
        )
        saved = server.save_book(
            _doc(
                [
                    {
                        "id": "task01",
                        "title": "Check the east aisle",
                        "list_id": "today",
                        "date": "2026-11-24",
                        "priority": "high",
                        "categories": ["three"],
                        "done": False,
                        "created": "2026-11-24",
                        "briefing": body,
                    }
                ]
            )
        )
        task = saved["tasks"][0]
        self.assertEqual(task["id"], "task01")
        self.assertEqual(task["title"], "Check the east aisle")
        self.assertEqual(task["categories"], ["three"])
        self.assertEqual(task["briefing"], body)
        self.assertEqual(saved["tag_colors"]["three"], "#8C2F2F")
        loaded = server.load_book()
        self.assertEqual(loaded["tasks"][0]["briefing"], body)
        self.assertEqual(loaded["tasks"][0]["id"], "task01")

    def test_missing_briefing_stays_absent(self) -> None:
        saved = server.save_book(
            _doc(
                [
                    {
                        "id": "task02",
                        "title": "An ordinary errand",
                        "list_id": "inbox",
                        "categories": ["soft-chore"],
                    }
                ]
            )
        )
        self.assertNotIn("briefing", saved["tasks"][0])
        self.assertEqual(saved["tasks"][0]["title"], "An ordinary errand")
        self.assertNotIn("briefing", server.load_book()["tasks"][0])

    def test_empty_briefing_is_omitted(self) -> None:
        saved = server.save_book(
            _doc(
                [
                    {
                        "id": "task03",
                        "title": "Blank notes",
                        "list_id": "inbox",
                        "briefing": "   \n\n  ",
                    }
                ]
            )
        )
        self.assertNotIn("briefing", saved["tasks"][0])

    def test_briefing_trimmed_to_limit(self) -> None:
        long = ("alpha\n" * 800) + "KEEP"
        self.assertGreater(len(long), server.BRIEFING_LIMIT)
        saved = server.save_book(
            _doc(
                [
                    {
                        "id": "task04",
                        "title": "Long file",
                        "list_id": "inbox",
                        "briefing": long,
                    }
                ]
            )
        )
        briefing = saved["tasks"][0]["briefing"]
        self.assertEqual(len(briefing), server.BRIEFING_LIMIT)
        self.assertTrue(briefing.startswith("alpha\n"))
        self.assertFalse(briefing.endswith("KEEP"))

    def test_newlines_normalized_and_title_still_capped(self) -> None:
        saved = server.save_book(
            _doc(
                [
                    {
                        "id": "task05",
                        "title": "T" * 250,
                        "list_id": "inbox",
                        "briefing": "line one\r\nline two\rline three\n",
                    }
                ]
            )
        )
        task = saved["tasks"][0]
        self.assertEqual(len(task["title"]), 200)
        self.assertEqual(task["briefing"], "line one\nline two\nline three")

    def test_put_without_field_drops_existing_briefing(self) -> None:
        server.save_book(
            _doc(
                [
                    {
                        "id": "task06",
                        "title": "Keep the title",
                        "list_id": "inbox",
                        "categories": ["must"],
                        "briefing": "This briefing should vanish on a whole-book PUT.",
                    }
                ]
            )
        )
        again = server.save_book(
            _doc(
                [
                    {
                        "id": "task06",
                        "title": "Keep the title",
                        "list_id": "inbox",
                        "categories": ["must"],
                    }
                ]
            )
        )
        self.assertEqual(again["tasks"][0]["title"], "Keep the title")
        self.assertEqual(again["tasks"][0]["categories"], ["must"])
        self.assertNotIn("briefing", again["tasks"][0])

    def test_http_round_trip_scratch_book(self) -> None:
        class H(server.Handler):
            def log_message(self, *args) -> None:  # noqa: ANN002
                return

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{httpd.server_address[1]}"
            payload = _doc(
                [
                    {
                        "id": "http01",
                        "title": "File the morning exhibit",
                        "list_id": "today",
                        "date": "2026-11-24",
                        "priority": "medium",
                        "categories": ["three"],
                        "done": False,
                        "created": "2026-11-24",
                        "briefing": "Bring the print to the locker.\nLeave a note for the night clerk.",
                    },
                    {
                        "id": "http02",
                        "title": "No story here",
                        "list_id": "inbox",
                    },
                ]
            )
            raw = json.dumps(payload).encode("utf-8")
            req = Request(base + "/api/book", data=raw, method="PUT")
            req.add_header("Content-Type", "application/json")
            req.add_header("Content-Length", str(len(raw)))
            with urlopen(req) as resp:
                self.assertEqual(resp.status, 200)
                saved = json.loads(resp.read().decode("utf-8"))
            by_id = {t["id"]: t for t in saved["tasks"]}
            self.assertEqual(
                by_id["http01"]["briefing"],
                "Bring the print to the locker.\nLeave a note for the night clerk.",
            )
            self.assertNotIn("briefing", by_id["http02"])
            with urlopen(base + "/api/book") as resp:
                self.assertEqual(resp.status, 200)
                got = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(got["tasks"][0]["briefing"], by_id["http01"]["briefing"])
            self.assertNotIn("briefing", got["tasks"][1])
            self.assertEqual(got["tag_colors"]["three"], "#8C2F2F")

            # A PUT that rebuilds the first task without briefing drops it.
            drop = _doc(
                [
                    {
                        "id": "http01",
                        "title": "File the morning exhibit",
                        "list_id": "today",
                        "date": "2026-11-24",
                        "priority": "medium",
                        "categories": ["three"],
                        "done": False,
                        "created": "2026-11-24",
                    },
                    {
                        "id": "http02",
                        "title": "No story here",
                        "list_id": "inbox",
                    },
                ]
            )
            raw = json.dumps(drop).encode("utf-8")
            req = Request(base + "/api/book", data=raw, method="PUT")
            req.add_header("Content-Type", "application/json")
            req.add_header("Content-Length", str(len(raw)))
            with urlopen(req) as resp:
                dropped = json.loads(resp.read().decode("utf-8"))
            self.assertNotIn("briefing", dropped["tasks"][0])
            self.assertEqual(dropped["tasks"][0]["title"], "File the morning exhibit")
        finally:
            httpd.shutdown()
            httpd.server_close()

        # The live book path was never pointed at during the test body.
        self.assertTrue(str(self.td) in str(server.BOOK))
        self.assertFalse(self._old_book.exists() and self._old_book == server.BOOK)


if __name__ == "__main__":
    unittest.main()
