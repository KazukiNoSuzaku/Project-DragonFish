"""File operations that need care on Windows.

Windows refuses to replace or open a file while another handle has it open without sharing
(another thread reading it, an antivirus scan, the search indexer). The refusal is brief, so
these helpers retry a `PermissionError` a few times with a short backoff. On macOS and Linux
the operations never hit this, and run once.
"""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Callable
from pathlib import Path

ATTEMPTS = 10
DELAY = 0.01  # seconds; grows linearly, so all attempts together wait about half a second


def _retry[T](action: Callable[[], T], attempts: int, delay: float) -> T:
    if sys.platform != "win32":
        return action()
    for attempt in range(1, attempts + 1):
        try:
            return action()
        except PermissionError:  # the file is in use: a timing problem, so try again
            if attempt == attempts:
                raise
            time.sleep(delay * attempt)
    raise AssertionError("unreachable")


def replace_file(
    src: str | os.PathLike[str],
    dst: str | os.PathLike[str],
    *,
    attempts: int = ATTEMPTS,
    delay: float = DELAY,
) -> None:
    """`os.replace(src, dst)`: atomically put `src` in place of `dst`."""
    _retry(lambda: os.replace(src, dst), attempts, delay)


def read_text(
    path: Path, encoding: str = "utf-8", *, attempts: int = ATTEMPTS, delay: float = DELAY
) -> str:
    """`path.read_text()`, tolerating the moment another thread replaces the file."""
    return _retry(lambda: path.read_text(encoding), attempts, delay)
