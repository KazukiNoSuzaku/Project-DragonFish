"""Slash commands."""

from __future__ import annotations

import os
import shlex
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from rich.table import Table
from rich.text import Text

from dragonfish.cli import theme
from dragonfish.core.config import PERMISSION_MODES

if TYPE_CHECKING:
    from dragonfish.cli.app import App


@dataclass(frozen=True)
class Command:
    name: str
    help: str
    run: Callable[[App, str], bool]  # returns False to exit the app


def _help(app: App, arg: str) -> bool:
    table = Table.grid(padding=(0, 2))
    for cmd in COMMANDS.values():
        table.add_row(Text(f"/{cmd.name}", style=f"bold {theme.ACCENT_BRIGHT}"), cmd.help)
    app.console.print(table)
    return True


def _clear(app: App, arg: str) -> bool:
    if app.sessions is not None:
        app.sessions.start_new()  # the old conversation stays saved and can be resumed
    else:
        app.agent.reset()
    app.console.clear()
    app.print_banner()
    app.console.print(Text("  Conversation cleared.", style=theme.MUTED))
    return True


def _cost(app: App, arg: str) -> bool:
    u = app.renderer.session_usage
    app.console.print(
        Text(
            f"  Session: {u.input_tokens:,} input · {u.output_tokens:,} output · "
            f"{u.cache_read_tokens:,} cached · ${u.cost_usd:.4f} (estimated)",
            style=theme.TEXT,
        )
    )
    return True


def _mode(app: App, arg: str) -> bool:
    if arg not in PERMISSION_MODES:
        app.console.print(
            Text(
                f"  Current mode: {app.agent.gate.mode}. "
                f"Choose one of: {', '.join(PERMISSION_MODES)}",
                style=theme.MUTED,
            )
        )
        return True
    app.agent.gate.set_mode(arg)
    app.console.print(Text(f"  Permission mode set to {arg}.", style=theme.TEXT))
    return True


def _tools(app: App, arg: str) -> bool:
    names = app.agent.registry.names()
    if not names:
        app.console.print(
            Text("  No tools yet (file and shell tools are coming).", style=theme.MUTED)
        )
    for name in names:
        tool = app.agent.registry.get(name)
        assert tool is not None
        app.console.print(
            Text.assemble(
                ("  ◆ ", theme.ACCENT),
                (name, f"bold {theme.TEXT}"),
                (f"  [{tool.permission.value}]", theme.MUTED),
            )
        )
    return True


def _sessions(app: App, arg: str) -> bool:
    if app.sessions is None:
        app.console.print(Text("  Sessions are not saved in this mode.", style=theme.MUTED))
        return True
    metas = app.sessions.store.list(app.agent.settings.workspace)
    if not metas:
        app.console.print(Text("  No saved sessions for this folder yet.", style=theme.MUTED))
        return True
    table = Table.grid(padding=(0, 2))
    for i, meta in enumerate(metas[:20], 1):
        current = meta.id == app.sessions.meta.id
        table.add_row(
            Text(f"{i:>2}", style=f"bold {theme.ACCENT_BRIGHT}"),
            Text(meta.updated.replace("T", " ")[:16], style=theme.MUTED),
            Text(
                (meta.title or "(untitled)") + ("  ← current" if current else ""), style=theme.TEXT
            ),
            Text(f"{meta.message_count} msgs", style=theme.MUTED),
        )
    app.console.print(table)
    app.console.print(Text("  Resume one with /resume <number>.", style=theme.MUTED))
    return True


def _resume(app: App, arg: str) -> bool:
    if app.sessions is None:
        app.console.print(Text("  Sessions are not saved in this mode.", style=theme.MUTED))
        return True
    if not arg:
        return _sessions(app, arg)
    try:
        loaded = app.sessions.resume(arg)
    except KeyError as exc:
        app.console.print(Text(f"  {exc.args[0]}", style=theme.ATTENTION))
        return True
    app.show_resumed(loaded)
    return True


def _memory(app: App, arg: str) -> bool:
    from rich.markdown import Markdown

    from dragonfish.core.memory import project_memory_path, user_memory_path

    s = app.agent.settings
    files = [
        ("Project", project_memory_path(s.workspace)),
        ("User", user_memory_path(s.data_dir)),
    ]
    if arg.startswith("edit"):
        which = arg.split()[1] if len(arg.split()) > 1 else "project"
        path = files[1][1] if which == "user" else files[0][1]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
        editor = os.environ.get("EDITOR", "nano")
        subprocess.call([*shlex.split(editor), str(path)])
        app.console.print(
            Text("  Saved. Memory changes apply from the next session (/clear).", style=theme.MUTED)
        )
        return True
    for label, path in files:
        app.console.print(
            Text.assemble((f"  {label} memory ", f"bold {theme.TEXT}"), (str(path), theme.MUTED))
        )
        if path.is_file() and path.read_text("utf-8").strip():
            app.console.print(Markdown(path.read_text("utf-8")))
        else:
            app.console.print(Text("  (empty)", style=theme.MUTED))
        app.console.print()
    app.console.print(
        Text("  Edit with /memory edit (project) or /memory edit user.", style=theme.MUTED)
    )
    return True


INIT_PROMPT = """\
Create a DRAGONFISH.md file in the workspace root that will help you work on this project in
future sessions. First explore the project (list the files, read the README and the main
config files). Then write DRAGONFISH.md with these sections, under 60 lines in total:
## Overview (what the project is), ## Commands (how to install, run, test and lint),
## Structure (the important folders and files), ## Conventions (code style and patterns).
Only include facts you verified. If DRAGONFISH.md already exists, improve it instead."""


def _init(app: App, arg: str) -> bool:
    app.run_task(lambda cancel: app.agent.run(INIT_PROMPT, cancel))
    return True


def _compact(app: App, arg: str) -> bool:
    app.run_task(app.agent.compact)
    return True


def _exit(app: App, arg: str) -> bool:
    return False


COMMANDS: dict[str, Command] = {
    c.name: c
    for c in [
        Command("help", "show this list", _help),
        Command("clear", "start a fresh conversation (the current one stays saved)", _clear),
        Command("sessions", "list saved conversations for this folder", _sessions),
        Command("resume", "resume a saved conversation: /resume <number>", _resume),
        Command("memory", "show memory; /memory edit [user] to edit it", _memory),
        Command("init", "explore the project and write DRAGONFISH.md", _init),
        Command("compact", "summarize the conversation to free up context", _compact),
        Command("cost", "tokens and estimated cost for this session", _cost),
        Command("mode", "permission mode: ask | auto-edit | yolo", _mode),
        Command("tools", "list the agent's tools", _tools),
        Command("exit", "quit DragonFish", _exit),
    ]
}
ALIASES = {"quit": "exit", "q": "exit", "?": "help"}


def dispatch(app: App, line: str) -> bool:
    name, _, arg = line[1:].strip().partition(" ")
    name = ALIASES.get(name, name)
    cmd = COMMANDS.get(name)
    if cmd is None:
        app.console.print(Text(f"  Unknown command /{name}. Try /help.", style=theme.ATTENTION))
        return True
    return cmd.run(app, arg.strip())
