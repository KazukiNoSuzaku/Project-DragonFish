"""The interactive REPL: prompt → agent (worker thread) → renderer (main thread)."""

from __future__ import annotations

import queue
import threading
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from prompt_toolkit import PromptSession
from prompt_toolkit.completion import WordCompleter
from prompt_toolkit.formatted_text import HTML
from prompt_toolkit.history import FileHistory
from prompt_toolkit.key_binding import KeyBindings
from prompt_toolkit.styles import Style as PTStyle
from rich.console import Console
from rich.padding import Padding
from rich.text import Text

from dragonfish.cli import commands, theme
from dragonfish.cli.banner import banner
from dragonfish.cli.render import Renderer, diff_view, short_args
from dragonfish.core.agent import Agent
from dragonfish.core.events import AgentEvent, PermissionAnswer, PermissionRequest
from dragonfish.core.sessions import LoadedSession, SessionBinding, save_problem_message
from dragonfish.tools.base import ToolError
from dragonfish.tools.fs import make_diff, resolve_in_workspace

_DONE = object()


@dataclass
class _Ask:
    request: PermissionRequest
    reply: queue.Queue[PermissionAnswer]


class App:
    def __init__(
        self,
        agent: Agent,
        console: Console | None = None,
        sessions: SessionBinding | None = None,
    ):
        self.agent = agent
        self.sessions = sessions
        self.console = console or Console(highlight=False)
        self._save_notes: list[tuple[str, str]] = []  # shown after the turn, not mid-render
        if sessions is not None:
            sessions.on_save_problem = lambda error: self._save_notes.append(
                save_problem_message(error)
            )
        self.renderer = Renderer(self.console)
        self._events: queue.Queue[Any] = queue.Queue()
        agent.ask_permission = self._ask_from_worker
        self.session = self._make_session()

    # ------------------------------------------------------------------ setup

    def _make_session(self) -> PromptSession[str]:
        data_dir = self.agent.settings.data_dir
        data_dir.mkdir(parents=True, exist_ok=True)
        keys = KeyBindings()

        @keys.add("escape", "enter")
        def _newline(event: Any) -> None:
            event.current_buffer.insert_text("\n")

        words = [f"/{name}" for name in commands.COMMANDS] + ["ask", "auto-edit", "yolo"]
        return PromptSession(
            history=FileHistory(str(data_dir / "history")),
            completer=WordCompleter(words, sentence=True),
            complete_while_typing=True,
            key_bindings=keys,
            bottom_toolbar=self._toolbar,
            style=PTStyle.from_dict(
                {
                    "bottom-toolbar": f"noreverse bg:default {theme.MUTED}",
                    "prompt": f"bold {theme.ACCENT_BRIGHT}",
                }
            ),
        )

    def _toolbar(self) -> HTML:
        s = self.agent.settings
        cost = self.renderer.session_usage.cost_usd
        model = s.display_model
        return HTML(
            f" <b>{model}</b> · effort {s.effort} · mode {self.agent.gate.mode}"
            f" · ${cost:.3f} · /help"
        )

    def print_banner(self) -> None:
        s = self.agent.settings
        self.console.print(
            banner(s.display_model, s.effort, self.agent.gate.mode, _home(str(s.workspace)))
        )

    # -------------------------------------------------------------------- run

    def run(self, resumed: LoadedSession | None = None) -> int:
        self.print_banner()
        if resumed is not None:
            self.show_resumed(resumed)
        last_interrupt = False
        while True:
            try:
                line = self.session.prompt([("class:prompt", "❯ ")])
            except KeyboardInterrupt:
                if last_interrupt:
                    return 0
                last_interrupt = True
                self.console.print(
                    Text("  Press Ctrl+C again or type /exit to quit.", style=theme.MUTED)
                )
                continue
            except EOFError:
                return 0
            last_interrupt = False
            line = line.strip()
            if not line:
                continue
            if line.startswith("/"):
                if not commands.dispatch(self, line):
                    return 0
                continue
            self._run_turn(line)

    def show_resumed(self, loaded: LoadedSession) -> None:
        """Print a short recap of a resumed session: its title and the last exchange."""
        self.console.print(
            Text.assemble(
                ("  Resumed ", theme.MUTED),
                (loaded.meta.title or loaded.meta.id, f"bold {theme.TEXT}"),
                (f"  ({loaded.meta.message_count} messages)", theme.MUTED),
            )
        )
        for role, text in recent_exchange(loaded.archived + loaded.messages):
            label = "you" if role == "user" else "dragonfish"
            short = text if len(text) < 300 else text[:300] + "…"
            self.console.print(Text(f"  {label}: {short}", style=theme.MUTED))
        self.console.print()

    def run_task(self, start: Callable[[threading.Event], Iterator[AgentEvent]]) -> None:
        """Run an agent generator (a message, /compact, ...) with the live renderer."""
        self._run_turn(start)

    def _run_turn(self, start: str | Callable[[threading.Event], Iterator[AgentEvent]]) -> None:
        if isinstance(start, str):
            text = start

            def start(cancel: threading.Event) -> Iterator[AgentEvent]:
                return self.agent.run(text, cancel)

        cancel = threading.Event()
        worker = threading.Thread(target=self._work, args=(start, cancel), daemon=True)
        self.console.print()
        self.renderer.start_turn()
        worker.start()
        while True:
            try:
                item = self._events.get(timeout=0.08)
            except queue.Empty:
                self.renderer.tick()
                continue
            except KeyboardInterrupt:
                cancel.set()  # the agent stops at the next safe point and reports it
                continue
            if item is _DONE:
                break
            if isinstance(item, _Ask):
                self.renderer.pause()
                item.reply.put(self._ask_user(item.request, cancel))
                continue
            self.renderer.handle(item)
        self.renderer.end_turn()
        worker.join(timeout=1)
        for level, text in self._save_notes:
            color = theme.ATTENTION if level == "warning" else theme.MUTED
            self.console.print(Text(f"  {text}", style=color))
        self._save_notes.clear()

    def _work(
        self, start: Callable[[threading.Event], Iterator[AgentEvent]], cancel: threading.Event
    ) -> None:
        try:
            for event in start(cancel):
                self._events.put(event)
        except Exception as exc:  # surface unexpected bugs instead of hanging the UI
            from dragonfish.core.events import AgentNotice, TurnFinished

            self._events.put(AgentNotice("error", f"Internal error: {type(exc).__name__}: {exc}"))
            self._events.put(TurnFinished("error"))
        finally:
            self._events.put(_DONE)

    # ------------------------------------------------------------ permissions

    def _ask_from_worker(self, request: PermissionRequest) -> PermissionAnswer:
        """Called on the agent thread: hand the question to the main thread and wait."""
        reply: queue.Queue[PermissionAnswer] = queue.Queue()
        self._events.put(_Ask(request, reply))
        return reply.get()

    def _ask_user(self, req: PermissionRequest, cancel: threading.Event) -> PermissionAnswer:
        q = Text()
        q.append("  ◆ ", style=f"bold {theme.ATTENTION}")
        q.append(req.name, style=f"bold {theme.TEXT}")
        q.append(f"  {short_args(req.input, 90)}\n", style=theme.MUTED)
        q.append(f"    {req.reason}", style=theme.MUTED)
        self.console.print(q)
        preview = permission_preview(req, self.agent.settings.workspace)
        if preview is not None:
            self.console.print(Padding(preview, (0, 0, 0, 4)))
        self.console.print()
        while True:
            try:
                answer = (
                    self.console.input(
                        f"    [bold {theme.ATTENTION}]Allow?[/] "
                        f"[{theme.MUTED}](y)es · (n)o · (a)lways[/] "
                    )
                    .strip()
                    .lower()
                )
            except (KeyboardInterrupt, EOFError):
                cancel.set()
                return "no"
            if answer in ("y", "yes"):
                return "yes"
            if answer in ("a", "always"):
                return "always"
            if answer in ("n", "no", ""):
                return "no"


def permission_preview(req: PermissionRequest, workspace: Path) -> Any:
    """Show what a file change will do before the user approves it."""
    inp = req.input
    try:
        if req.name == "edit_file":
            diff = make_diff(inp["path"], inp["old_string"], inp["new_string"])
            return diff_view(diff, max_lines=30)
        if req.name == "write_file":
            target = resolve_in_workspace(workspace, inp["path"])
            before = target.read_text(errors="replace") if target.is_file() else ""
            return diff_view(make_diff(inp["path"], before, inp["content"]), max_lines=30)
    except (KeyError, ToolError, OSError):
        return None  # the tool itself will report the problem
    return None


def _home(path: str) -> str:
    home = str(Path.home())
    return "~" + path[len(home) :] if path.startswith(home) else path


def recent_exchange(messages: list[dict[str, Any]], pairs: int = 1) -> list[tuple[str, str]]:
    """The last user message and assistant reply with text, oldest first."""
    found: list[tuple[str, str]] = []
    for msg in reversed(messages):
        content = msg["content"]
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
        texts = [
            b.get("text", "")
            for b in blocks
            if isinstance(b, dict) and b.get("type") == "text" and b.get("text")
        ]
        if texts:
            found.append((msg["role"], " ".join(" ".join(texts).split())))
        if len(found) >= pairs * 2:
            break
    return list(reversed(found))
