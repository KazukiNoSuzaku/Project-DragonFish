"""Saved sessions: every conversation is written to ~/.dragonfish/sessions/<id>.json.

The file holds metadata, the working history the model sees, and any history archived by
summarization (so the full conversation can still be shown). It is rewritten atomically after
every step, so a crash loses at most the step in progress.
"""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import tempfile
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

from dragonfish.platform.files import read_text, replace_file

if TYPE_CHECKING:
    from dragonfish.core.agent import Agent

TITLE_CHARS = 60


def to_jsonable(obj: Any) -> Any:
    """Convert history (which may contain SDK objects) into plain JSON data."""
    if hasattr(obj, "model_dump"):
        return obj.model_dump(mode="json", exclude_none=True)
    if isinstance(obj, dict):
        return {k: to_jsonable(v) for k, v in obj.items()}
    if isinstance(obj, list | tuple):
        return [to_jsonable(v) for v in obj]
    return obj


def first_user_text(messages: list[dict[str, Any]]) -> str:
    for msg in messages:
        if msg["role"] != "user":
            continue
        content = msg["content"]
        if isinstance(content, str):
            return content
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                return str(block["text"])
    return ""


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


@dataclass
class SessionMeta:
    id: str
    workspace: str
    model: str
    title: str = ""
    created: str = field(default_factory=_now)
    updated: str = field(default_factory=_now)
    message_count: int = 0


@dataclass
class LoadedSession:
    meta: SessionMeta
    messages: list[dict[str, Any]]
    archived: list[dict[str, Any]]


class SessionStore:
    def __init__(self, data_dir: Path):
        self.dir = data_dir / "sessions"

    def new(self, workspace: Path, model: str) -> SessionMeta:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        return SessionMeta(f"{stamp}-{secrets.token_hex(2)}", str(workspace), model)

    def path(self, session_id: str) -> Path:
        return self.dir / f"{session_id}.json"

    def save(
        self,
        meta: SessionMeta,
        messages: list[dict[str, Any]],
        archived: list[dict[str, Any]] | None = None,
    ) -> None:
        if not messages and not archived:
            return  # never save empty sessions
        meta.updated = _now()
        meta.message_count = len(archived or []) + len(messages)
        if not meta.title:
            text = " ".join(first_user_text(archived or messages).split())
            meta.title = text[:TITLE_CHARS] + ("…" if len(text) > TITLE_CHARS else "")
        data = {
            "meta": asdict(meta),
            "messages": to_jsonable(messages),
            "archived": to_jsonable(archived or []),
        }
        self.dir.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.dir, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False)
            # Atomic: readers never see a half-written file. Retries while Windows reports
            # the file as in use (e.g. another thread listing the sessions).
            replace_file(tmp, self.path(meta.id))
        finally:
            with contextlib.suppress(FileNotFoundError, PermissionError):
                os.unlink(tmp)  # only still there if the save failed

    def list(self, workspace: Path | None = None) -> list[SessionMeta]:
        metas = []
        for file in self.dir.glob("*.json"):
            try:
                meta = SessionMeta(**json.loads(file.read_text("utf-8"))["meta"])
            except (OSError, ValueError, KeyError, TypeError):
                continue  # skip unreadable files rather than failing the whole list
            if workspace is None or Path(meta.workspace) == workspace:
                metas.append(meta)
        return sorted(metas, key=lambda m: m.updated, reverse=True)

    def find(self, key: str, workspace: Path | None = None) -> SessionMeta:
        """Find a session by id, unique id prefix, or 1-based position in the list."""
        metas = self.list(workspace)
        if key.isdigit() and 1 <= int(key) <= len(metas) and len(key) < 4:
            return metas[int(key) - 1]
        matches = [m for m in self.list() if m.id.startswith(key)]
        if len(matches) == 1:
            return matches[0]
        if not matches:
            raise KeyError(f"No session matches {key!r}.")
        raise KeyError(f"{len(matches)} sessions match {key!r}; use more of the id.")

    def load(self, session_id: str) -> LoadedSession:
        data = json.loads(read_text(self.path(session_id)))
        return LoadedSession(SessionMeta(**data["meta"]), data["messages"], data["archived"])

    def delete(self, session_id: str) -> None:
        self.path(session_id).unlink(missing_ok=True)


def save_problem_message(error: OSError | None) -> tuple[str, str]:
    """(level, text) telling the user that saving failed, or that it works again."""
    if error is None:
        return "info", "Saving works again; this conversation is saved."
    reason = error.strerror or str(error)
    return (
        "warning",
        f"This conversation can't be saved ({reason}). DragonFish keeps working, but if you "
        "close it now the conversation is lost. Free up disk space or check the "
        "~/.dragonfish folder.",
    )


class SessionBinding:
    """Connects an Agent to the store: saves after every change, switches sessions."""

    def __init__(self, store: SessionStore, agent: Agent):
        self.store = store
        self.agent = agent
        self.meta = store.new(agent.settings.workspace, agent.settings.display_model)
        self.last_save_error: OSError | None = None  # set when an automatic save failed
        # Called once when automatic saving starts failing (with the error) and once when it
        # works again (with None), so the interface can tell the user.
        self.on_save_problem: Callable[[OSError | None], None] | None = None
        agent.on_change = self.autosave

    def save(self, agent: Agent | None = None) -> None:
        a = agent or self.agent
        self.store.save(self.meta, a.messages, a.archived)

    def autosave(self, agent: Agent | None = None) -> None:
        """Save after an agent step. A failure must not stop the agent's work: it is recorded,
        and the next step's save writes the whole history again anyway."""
        try:
            self.save(agent)
        except OSError as exc:
            first_failure = self.last_save_error is None
            self.last_save_error = exc
            if first_failure and self.on_save_problem:
                self.on_save_problem(exc)
        else:
            recovered = self.last_save_error is not None
            self.last_save_error = None
            if recovered and self.on_save_problem:
                self.on_save_problem(None)

    def start_new(self) -> None:
        self.save()
        self.agent.reset()
        self.meta = self.store.new(self.agent.settings.workspace, self.agent.settings.display_model)

    def resume(self, key: str) -> LoadedSession:
        """Load a session by id, prefix, list number, or "latest" (for this workspace)."""
        workspace = self.agent.settings.workspace
        if key == "latest":
            metas = self.store.list(workspace)
            if not metas:
                raise KeyError("No saved sessions for this folder yet.")
            meta = metas[0]
        else:
            meta = self.store.find(key, workspace)
        self.save()
        loaded = self.store.load(meta.id)
        self.agent.reset()
        self.agent.messages.extend(loaded.messages)
        self.agent.archived.extend(loaded.archived)
        self.meta = loaded.meta
        return loaded
