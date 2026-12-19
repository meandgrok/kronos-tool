#!/usr/bin/env python3
"""KRONOS in ROM DECK's Deck Host window.

Looks for the Deck Host beside this ROM in a Pocket ROM collection. For a
standalone copy without ROM DECK, use run-standalone.py instead.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# KRONOS -> its maker folder -> the ROM collection root
DECK = ROOT.parents[1] / "Maker_CC" / "ROM_DECK" / "shell" / "deck_host.py"
PORT = os.environ.get("ABUJO_PORT", "43350")
URL = f"http://127.0.0.1:{PORT}/"
HEALTH = f"http://127.0.0.1:{PORT}/api/health"


def main() -> int:
    if not (ROOT / "server.py").is_file():
        print("server missing", file=sys.stderr)
        return 1
    if not DECK.is_file():
        print(f"Deck Host not found: {DECK}", file=sys.stderr)
        print("Running standalone instead: python run-standalone.py", file=sys.stderr)
        return subprocess.call([sys.executable, str(ROOT / "run-standalone.py"), *sys.argv[1:]])
    width = os.environ.get("ABUJO_WIDTH", "960")
    height = os.environ.get("ABUJO_HEIGHT", "700")
    cmd = [
        sys.executable,
        str(DECK),
        "--title",
        "KRONOS",
        "--profile",
        "desk",
        "--width",
        str(width),
        "--height",
        str(height),
        "--url",
        URL,
        "--health",
        HEALTH,
        "--health-timeout",
        "20",
        "--spawn",
        f"{sys.executable} server.py",
        "--spawn-cwd",
        str(ROOT),
    ]
    print(f"KRONOS · kronos.abj · Deck Host {width}x{height}")
    return subprocess.call(cmd)


if __name__ == "__main__":
    raise SystemExit(main())
