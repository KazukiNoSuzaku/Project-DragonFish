"""`dragonfish serve`: the backend for the desktop app.

A FastAPI app with one WebSocket endpoint. It runs the same Agent as the CLI and streams its
events as JSON. It listens on 127.0.0.1 only and requires a secret token on every connection,
so other programs and web pages on this machine cannot drive the agent.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import contextlib
import json
import os
import secrets
import socket
import threading
from collections.abc import AsyncIterator, Callable
from dataclasses import asdict, replace
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from dragonfish import __version__
from dragonfish.core.agent import Agent
from dragonfish.core.config import (
    DEFAULT_LOCAL_CONTEXT,
    PERMISSION_MODES,
    Settings,
    load_system_prompt,
)
from dragonfish.core.events import AgentNotice, PermissionAnswer, PermissionRequest, TurnFinished
from dragonfish.core.memory import project_memory_path, user_memory_path
from dragonfish.core.permissions import PermissionGate
from dragonfish.core.sessions import SessionBinding, SessionStore, save_problem_message
from dragonfish.providers.base import Provider
from dragonfish.server.machine import machine_info
from dragonfish.server.protocol import PROTOCOL_VERSION, encode_event, transcript
from dragonfish.tools import default_tools
from dragonfish.tools.base import Tool, ToolError
from dragonfish.tools.fs import SKIP_DIRS, make_diff, resolve_in_workspace
from dragonfish.tools.registry import Registry

MAX_FILE_BYTES = 1_000_000
MAX_TREE_ENTRIES = 2_000

Send = Callable[[dict[str, Any]], None]


def allowed_origin(origin: str | None) -> bool:
    """Accept the desktop app (file:// pages send "null" or "file://") and local dev servers."""
    if origin in (None, "null", "file://"):
        return True
    parsed = urlparse(origin)
    return parsed.scheme in ("http", "https") and parsed.hostname in ("localhost", "127.0.0.1")


class Backend:
    """Owns the model (loaded once), the session store, and the current agent."""

    def __init__(
        self,
        settings: Settings,
        provider: Provider,
        tools: list[Tool] | None = None,
        resume: str | None = None,
    ):
        self.settings = settings
        self.provider = provider
        self.tools = tools if tools is not None else default_tools()
        self.store = SessionStore(settings.data_dir)
        self.gate = PermissionGate(settings.permission_mode)
        self.agent = self._make_agent()
        self.binding = SessionBinding(self.store, self.agent)
        self.binding.on_save_problem = self._save_problem
        if resume:  # e.g. the app restarted the backend after a settings change
            with contextlib.suppress(KeyError):
                self.binding.resume(resume)
        self.send: Send = lambda message: None  # replaced when a client connects
        self._running = False  # true from a task's start until its TurnFinished
        self._cancel = threading.Event()
        self._answers: dict[str, asyncio.Future[PermissionAnswer]] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._machine: dict[str, Any] | None = None  # probed once, on first use

    def _make_agent(self) -> Agent:
        agent = Agent(
            self.provider,
            Registry(self.tools),
            self.gate,
            self.settings,
            load_system_prompt(self.settings),
            ask_permission=self._ask_permission,
        )
        return agent

    def _save_problem(self, error: OSError | None) -> None:
        level, text = save_problem_message(error)
        self.send(encode_event(AgentNotice(level, text)))  # type: ignore[arg-type]

    @property
    def busy(self) -> bool:
        return self._running

    # ---------------------------------------------------------------- state

    def state(self) -> dict[str, Any]:
        s = self.settings
        return {
            "type": "state",
            "version": __version__,
            "protocol": PROTOCOL_VERSION,
            "machine": self.machine(),
            "model": s.display_model,
            "provider": s.provider,
            "effort": s.effort,
            "mode": self.gate.mode,
            "workspace": str(s.workspace),
            "context_limit": (s.local_context or DEFAULT_LOCAL_CONTEXT)
            if s.provider == "local"
            else 1_000_000,
            "context_tokens": self.agent.context_tokens,
            "busy": self.busy,
            "session": asdict(self.binding.meta),
            "transcript": transcript(self.agent.archived + self.agent.messages),
        }

    def machine(self) -> dict[str, Any]:
        if self._machine is None:
            self._machine = machine_info(self.settings)
        return self._machine

    def sessions(self) -> dict[str, Any]:
        metas = self.store.list(self.settings.workspace)
        return {
            "type": "sessions",
            "current": self.binding.meta.id,
            "sessions": [asdict(m) for m in metas],
        }

    # ---------------------------------------------------------------- tasks

    def start(self, run: Callable[[threading.Event], Any]) -> None:
        if self.busy:
            self.send({"type": "error", "message": "DragonFish is still working on the last task."})
            return
        self._cancel = threading.Event()
        self._running = True

        def work() -> None:
            first = True
            try:
                for event in run(self._cancel):
                    if isinstance(event, TurnFinished):
                        self._running = False  # idle before the client hears "finished"
                    self.send(encode_event(event))
                    if first:  # the session is saved by now: show it in the sidebar
                        self.send(self.sessions())
                        first = False
            except Exception as exc:  # report bugs to the UI instead of dying silently
                self._running = False
                self.send(encode_event(AgentNotice("error", f"Internal error: {exc}")))
                self.send(encode_event(TurnFinished("error")))
            finally:
                self._running = False
                self.send(self.sessions())

        threading.Thread(target=work, daemon=True, name="dragonfish-agent").start()

    def cancel(self) -> None:
        self._cancel.set()
        for future in list(self._answers.values()):  # unblock a pending approval
            if not future.done():
                self._call_in_loop(_set_if_pending, future, "no")

    def deny_pending(self) -> None:
        """Answer every open approval "no". Runs on the event loop (the client went away)."""
        for future in list(self._answers.values()):
            _set_if_pending(future, "no")

    def _call_in_loop(self, fn: Callable[..., Any], *args: Any) -> bool:
        """Schedule `fn(*args)` on the event loop from another thread.

        Returns False if there is no running loop any more (the client disconnected and the
        loop closed): the call is dropped rather than raising "Event loop is closed".
        """
        loop = self._loop
        if loop is None or loop.is_closed():
            return False
        try:
            loop.call_soon_threadsafe(fn, *args)
        except RuntimeError:  # closed between the check and the call
            return False
        return True

    def _ask_permission(self, request: PermissionRequest) -> PermissionAnswer:
        """Called on the agent thread; waits for the client's answer.

        Without a client to answer (none connected, or it disconnected and its event loop
        closed), the answer is "no": nothing runs without approval.
        """
        loop = self._loop
        if loop is None or loop.is_closed():
            return "no"
        request_id = secrets.token_hex(6)

        async def wait() -> PermissionAnswer:
            future: asyncio.Future[PermissionAnswer] = loop.create_future()
            self._answers[request_id] = future
            self.send(
                {
                    "type": "permission_request",
                    "id": request_id,
                    "tool_use_id": request.id,
                    "name": request.name,
                    "input": request.input,
                    "reason": request.reason,
                    "preview": self._preview(request),
                }
            )
            try:
                return await future
            finally:
                self._answers.pop(request_id, None)

        coroutine = wait()
        try:
            pending = asyncio.run_coroutine_threadsafe(coroutine, loop)
        except RuntimeError:  # the loop closed just now
            coroutine.close()  # never scheduled: close it to avoid a "never awaited" warning
            return "no"
        try:
            return pending.result()
        except (concurrent.futures.CancelledError, RuntimeError):
            # The loop shut down while waiting. CancelledError is a BaseException, so without
            # this it would escape the agent thread's error handling.
            return "no"

    def answer(self, request_id: str, answer: str) -> None:
        future = self._answers.get(request_id)
        if future and not future.done():
            future.set_result(answer if answer in ("yes", "no", "always") else "no")  # type: ignore[arg-type]

    def _preview(self, request: PermissionRequest) -> str | None:
        inp = request.input
        try:
            if request.name == "edit_file":
                return make_diff(inp["path"], inp["old_string"], inp["new_string"])
            if request.name == "write_file":
                target = resolve_in_workspace(self.settings.workspace, inp["path"])
                before = target.read_text(errors="replace") if target.is_file() else ""
                return make_diff(inp["path"], before, inp["content"])
        except (KeyError, ToolError, OSError):
            return None
        return None

    # ------------------------------------------------------------ sessions

    def new_session(self) -> None:
        if not self.busy:
            self.binding.start_new()

    def resume(self, session_id: str) -> None:
        if not self.busy:
            self.binding.resume(session_id)

    # ---------------------------------------------------------- workspace

    def file_tree(self) -> dict[str, Any]:
        root = self.settings.workspace
        entries: list[dict[str, Any]] = []
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            rel_dir = Path(dirpath).relative_to(root)
            # Forward slashes on every OS: the app splits tree paths on "/" (and the file
            # tools use the same form).
            for d in dirnames:
                entries.append({"path": (rel_dir / d).as_posix(), "dir": True})
            for f in sorted(filenames):
                if f != ".DS_Store":
                    entries.append({"path": (rel_dir / f).as_posix(), "dir": False})
            if len(entries) > MAX_TREE_ENTRIES:
                break
        entries.sort(key=lambda e: e["path"].lower())
        return {"type": "file_tree", "root": str(root), "entries": entries[:MAX_TREE_ENTRIES]}

    def read_file(self, path: str) -> dict[str, Any]:
        target = resolve_in_workspace(self.settings.workspace, path)
        if not target.is_file():
            raise ToolError(f"{path} is not a file.")
        if target.stat().st_size > MAX_FILE_BYTES:
            raise ToolError(f"{path} is too large to show.")
        data = target.read_bytes()
        if b"\0" in data[:8192]:
            raise ToolError(f"{path} is a binary file.")
        return {"type": "file_content", "path": path, "content": data.decode(errors="replace")}

    # ---------------------------------------------------------------- memory

    def memory(self) -> dict[str, Any]:
        project = project_memory_path(self.settings.workspace)
        user = user_memory_path(self.settings.data_dir)
        return {
            "type": "memory",
            "project": {"path": str(project), "content": _read(project)},
            "user": {"path": str(user), "content": _read(user)},
        }

    def set_memory(self, scope: str, content: str) -> None:
        if scope == "user":
            path = user_memory_path(self.settings.data_dir)
        else:
            path = project_memory_path(self.settings.workspace)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    # ---------------------------------------------------------------- dispatch

    def handle(self, message: dict[str, Any]) -> None:
        kind = message.get("type")
        try:
            if kind == "hello":
                self.send(self.state())
                self.send(self.sessions())
            elif kind == "send_message":
                text = str(message.get("text", "")).strip()
                if text:
                    self.start(lambda cancel: self.agent.run(text, cancel))
            elif kind == "compact":
                self.start(self.agent.compact)
            elif kind == "cancel":
                self.cancel()
            elif kind == "permission_answer":
                self.answer(str(message.get("id")), str(message.get("answer")))
            elif kind == "new_session":
                self.new_session()
                self.send(self.state())
                self.send(self.sessions())
            elif kind == "resume_session":
                self.resume(str(message.get("id")))
                self.send(self.state())
                self.send(self.sessions())
            elif kind == "list_sessions":
                self.send(self.sessions())
            elif kind == "delete_session":
                if message.get("id") != self.binding.meta.id:
                    self.store.delete(str(message.get("id")))
                self.send(self.sessions())
            elif kind == "list_files":
                self.send(self.file_tree())
            elif kind == "read_file":
                self.send(self.read_file(str(message.get("path", ""))))
            elif kind == "get_memory":
                self.send(self.memory())
            elif kind == "set_memory":
                self.set_memory(str(message.get("scope")), str(message.get("content", "")))
                self.send(self.memory())
            elif kind == "set_mode":
                mode = str(message.get("mode"))
                if mode in PERMISSION_MODES:
                    self.gate.set_mode(mode)
                self.send(self.state())
            else:
                self.send({"type": "error", "message": f"Unknown message type {kind!r}."})
        except (ToolError, KeyError, OSError) as exc:
            self.send({"type": "error", "message": str(exc.args[0] if exc.args else exc)})


def _set_if_pending(future: asyncio.Future[PermissionAnswer], answer: PermissionAnswer) -> None:
    # Runs on the loop, possibly after the client already answered: set_result would raise.
    if not future.done():
        future.set_result(answer)


def _read(path: Path) -> str:
    return path.read_text("utf-8", errors="replace") if path.is_file() else ""


def create_app(backend: Backend, token: str, on_ready: Callable[[], None] | None = None) -> FastAPI:
    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if on_ready is not None:
            on_ready()
        yield

    app = FastAPI(
        title="DragonFish", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan
    )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.websocket("/ws")
    async def ws(socket_: WebSocket) -> None:
        given = socket_.query_params.get("token", "")
        if not secrets.compare_digest(given, token) or not allowed_origin(
            socket_.headers.get("origin")
        ):
            await socket_.close(code=4401)
            return
        await socket_.accept()
        loop = asyncio.get_running_loop()
        backend._loop = loop
        outbox: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        # Agent threads call send(); hop onto the event loop to write to the socket.

        def send(message: dict[str, Any]) -> None:
            # An agent thread may still be finishing after the client left and this loop
            # closed: there is no one to send to, so drop the message instead of raising.
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(outbox.put_nowait, message)

        backend.send = send

        async def writer() -> None:
            while True:
                message = await outbox.get()
                await socket_.send_text(json.dumps(message, ensure_ascii=False))

        writer_task = asyncio.create_task(writer())
        try:
            while True:
                raw = await socket_.receive_text()
                try:
                    message = json.loads(raw)
                except ValueError:
                    continue
                # Handlers are quick (agent work runs on its own thread), but some touch disk.
                await loop.run_in_executor(None, backend.handle, message)
        except WebSocketDisconnect:
            pass
        finally:
            writer_task.cancel()
            backend.send = lambda message: None
            # No client is left to answer an open approval: deny it, so the agent thread
            # carries on (and finishes) instead of waiting forever.
            backend.deny_pending()

    return app


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def serve(
    settings: Settings,
    provider: Provider,
    port: int = 0,
    tools: list[Tool] | None = None,
    resume: str | None = None,
) -> None:
    """Run the backend. Prints one JSON line with the port once it is ready (for the app)."""
    import uvicorn

    token = os.environ.get("DRAGONFISH_SERVER_TOKEN") or secrets.token_urlsafe(32)
    port = port or free_port()
    backend = Backend(settings, provider, tools, resume)
    ready: dict[str, Any] = {"ready": True, "port": port}
    if "DRAGONFISH_SERVER_TOKEN" not in os.environ:
        ready["token"] = token  # only print the token if the caller did not supply it
    app = create_app(backend, token, on_ready=lambda: print(json.dumps(ready), flush=True))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


def settings_for_workspace(settings: Settings, workspace: Path) -> Settings:
    return replace(settings, workspace=workspace)
