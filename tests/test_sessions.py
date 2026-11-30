"""Session saving under concurrency, and the Windows file-in-use retry behind it."""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path

import pytest

from dragonfish.core.sessions import SessionBinding, SessionStore
from dragonfish.platform import files


def test_saves_succeed_while_another_thread_lists_sessions(tmp_path):
    """On Windows, replacing a file another thread is reading used to fail (WinError 5)."""
    store = SessionStore(tmp_path)
    workspace = tmp_path / "ws"
    meta = store.new(workspace, "mock")
    stop = threading.Event()

    def keep_listing() -> None:
        while not stop.is_set():
            store.list(workspace)

    reader = threading.Thread(target=keep_listing)
    reader.start()
    failures: list[BaseException] = []
    try:
        for i in range(300):
            try:
                store.save(meta, [{"role": "user", "content": f"message {i}"}])
            except OSError as exc:
                failures.append(exc)
    finally:
        stop.set()
        reader.join()
    assert failures == []
    assert list(store.dir.glob("*.tmp")) == []  # no leftovers from the temp-file writes
    assert store.load(meta.id).messages == [{"role": "user", "content": "message 299"}]


def test_failed_save_leaves_no_temp_file(tmp_path, monkeypatch):
    store = SessionStore(tmp_path)
    meta = store.new(tmp_path, "mock")

    def refuse(src, dst, **kwargs):
        raise PermissionError("in use")

    monkeypatch.setattr("dragonfish.core.sessions.replace_file", refuse)
    with pytest.raises(PermissionError):
        store.save(meta, [{"role": "user", "content": "hi"}])
    assert list(store.dir.glob("*")) == []


def test_autosave_failure_does_not_stop_the_agent(tmp_path, monkeypatch):
    from dragonfish.core.agent import Agent
    from dragonfish.core.config import Settings
    from dragonfish.core.events import TurnFinished
    from dragonfish.core.permissions import PermissionGate
    from dragonfish.providers.mock import MockProvider, mock_turn
    from dragonfish.tools.registry import Registry

    settings = Settings(workspace=tmp_path, data_dir=tmp_path / "home")
    agent = Agent(
        MockProvider([mock_turn("hello")]), Registry([]), PermissionGate("ask"), settings, "sys"
    )
    binding = SessionBinding(SessionStore(settings.data_dir), agent)

    def disk_full(*args, **kwargs):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(binding.store, "save", disk_full)
    events = list(agent.run("hi"))
    assert events[-1] == TurnFinished("end_turn")
    assert isinstance(binding.last_save_error, OSError)


# --- the retry helper ---------------------------------------------------------------------


def test_replace_retries_while_the_file_is_in_use(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")  # the retry only runs on Windows
    calls = []
    real_replace = os.replace

    def flaky_replace(src, dst):
        calls.append(1)
        if len(calls) < 3:
            raise PermissionError(13, "in use")
        real_replace(src, dst)

    monkeypatch.setattr(files.os, "replace", flaky_replace)
    (tmp_path / "a").write_text("new")
    files.replace_file(tmp_path / "a", tmp_path / "b", delay=0)
    assert len(calls) == 3 and (tmp_path / "b").read_text() == "new"


def test_replace_gives_up_after_the_last_attempt(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")

    def always_in_use(src, dst):
        raise PermissionError(13, "in use")

    monkeypatch.setattr(files.os, "replace", always_in_use)
    with pytest.raises(PermissionError):
        files.replace_file(tmp_path / "a", tmp_path / "b", attempts=3, delay=0)


def test_other_errors_are_not_retried(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    calls = []

    def missing(path: Path, encoding: str = "utf-8") -> str:
        calls.append(1)
        raise FileNotFoundError(path)

    monkeypatch.setattr(Path, "read_text", missing)
    with pytest.raises(FileNotFoundError):
        files.read_text(tmp_path / "nope", delay=0)
    assert len(calls) == 1
