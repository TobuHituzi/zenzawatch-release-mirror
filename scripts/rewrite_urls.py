#!/usr/bin/env python3
"""Rewrite @updateURL / @downloadURL in userscript files.

Usage: rewrite_urls.py <file> [<file> ...]

For each file, both URLs are replaced with this repository's fixed
"latest release" download URL for the same filename:
  https://github.com/TobuHituzi/zenzawatch-release-mirror/releases/latest/download/<filename>

@version and everything else are left untouched. Exits non-zero if a
file has no @updateURL/@downloadURL line or the rewrite did not stick.
"""
import re
import sys
from pathlib import Path

BASE = "https://github.com/TobuHituzi/zenzawatch-release-mirror/releases/latest/download"
PATTERN = re.compile(r"^(\s*//\s*@(?:updateURL|downloadURL)\s+)\S+\s*$", re.MULTILINE)


def rewrite(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    url = f"{BASE}/{path.name}"
    new_text, count = PATTERN.subn(lambda m: m.group(1) + url, text)
    if count == 0:
        raise SystemExit(f"error: no @updateURL/@downloadURL found in {path}")
    if url not in new_text:
        raise SystemExit(f"error: rewrite verification failed for {path}")
    path.write_text(new_text, encoding="utf-8")
    print(f"rewrote {count} URL line(s) in {path.name} -> {url}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("usage: rewrite_urls.py <file> [<file> ...]")
    for arg in sys.argv[1:]:
        rewrite(Path(arg))
