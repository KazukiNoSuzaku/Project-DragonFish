"""Command-line entry point: `dragonfish`."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from contextlib import AbstractContextManager, nullcontext
from pathlib import Path
from typing import Any

from dragonfish import __version__
from dragonfish.core.agent import Agent
from dragonfish.core.config import (
    EFFORT_LEVELS,
    PERMISSION_MODES,
    Settings,
    load_settings,
    load_system_prompt,
)
from dragonfish.core.permissions import PermissionGate
from dragonfish.providers.base import Provider, ProviderError
from dragonfish.tools.registry import Registry


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dragonfish",
        description="DragonFish: an AI coding agent for your terminal.",
    )
    parser.add_argument("--version", action="version", version=f"DragonFish {__version__}")
    parser.add_argument("--model", help="model id (default: claude-opus-5-5)")
    parser.add_argument("--effort", choices=EFFORT_LEVELS, help="reasoning effort")
    parser.add_argument("--mode", choices=PERMISSION_MODES, help="permission mode")
    parser.add_argument(
        "--workspace", type=Path, help="folder the agent may work in (default: cwd)"
    )
    parser.add_argument("-p", "--print", dest="prompt", help="run one prompt headless and exit")
    parser.add_argument(
        "--demo", action="store_true", help="try the UI offline with a scripted model (no API key)"
    )
    parser.add_argument(
        "--local",
        action="store_true",
        help="run a local open model (Qwen, in-process: MLX on Apple Silicon, llama.cpp "
        "elsewhere) instead of Claude",
    )
    parser.add_argument(
        "--resume",
        nargs="?",
        const="latest",
        metavar="ID",
        help="resume the last conversation in this folder (or the one with this id)",
    )
    parser.add_argument(
        "--local-model",
        help="Hugging Face model repo id (default: a Qwen3.5 size picked for this machine)",
    )
    return parser


def build_agent(settings: Settings, demo: bool, interactive: bool = True) -> Agent:
    from dragonfish.tools import default_tools

    registry = Registry(default_tools())
    provider: Provider
    if demo:
        from dragonfish.providers.demo import LOOK_AROUND, DemoProvider

        provider = DemoProvider()
        registry = Registry([LOOK_AROUND])
    elif settings.provider == "local":
        provider, settings = _start_local(settings, interactive)  # settings gain the model
    else:
        from dragonfish.providers.anthropic_provider import AnthropicProvider

        provider = AnthropicProvider(settings)  # raises ProviderError without credentials
    return Agent(
        provider,
        registry,
        PermissionGate(settings.permission_mode),
        settings,
        load_system_prompt(settings),
    )


def _start_local(settings: Settings, interactive: bool = True) -> tuple[Provider, Settings]:
    """Pick, download if needed, and load the local model.

    Interactive (the CLI) asks before downloading. Non-interactive (`dragonfish serve`, started
    by the desktop app, where the user picked the model in Settings) downloads straight away
    and reports progress as JSON status lines on stdout.
    """
    from rich.console import Console

    from dragonfish.providers.local_engines import start_local
    from dragonfish.providers.local_models import ModelChoice

    console = Console(stderr=True)

    def confirm(choice: ModelChoice, target: Path) -> bool:
        size = f" (about {choice.size_gb:g} GB)" if choice.size_gb else ""
        name = choice.file or choice.repo
        if not interactive:
            _status(f"Downloading {name}{size} (first use only; this can take a while)…")
            return True
        console.print(
            f"[bold]{name}[/] is not downloaded yet{size}; {choice.reason}.\n"
            f"It will be saved to {target}."
        )
        return console.input("Download it now? [Y/n] ").strip().lower() in ("", "y", "yes")

    def loading(message: str) -> AbstractContextManager[Any]:
        if interactive:
            return console.status(message, spinner="dots")
        _status(message)
        return nullcontext()

    return start_local(settings, confirm, loading=loading)


def _status(message: str) -> None:
    """A progress line for the desktop app, which reads the backend's stdout."""
    import json

    print(json.dumps({"status": message}), flush=True)


def run_headless(agent: Agent, prompt: str) -> int:
    from dragonfish.cli.plain import PlainPrinter

    # Headless runs never prompt: anything needing approval is denied unless --mode yolo.
    printer = PlainPrinter()
    finished = "end_turn"
    for event in agent.run(prompt):
        printer.handle(event)
        finished = getattr(event, "stop_reason", finished)
    return 0 if finished == "end_turn" else 1


def serve_main(argv: Sequence[str]) -> int:
    """`dragonfish serve`: run the backend for the desktop app."""
    parser = build_parser()
    parser.prog = "dragonfish serve"
    parser.add_argument("--port", type=int, default=0, help="port (default: a free port)")
    args = parser.parse_args(argv)
    settings = load_settings(args)
    try:
        agent = build_agent(settings, args.demo, interactive=False)
    except ProviderError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # e.g. the download failed: say why instead of a traceback
        print(f"error: could not start the model: {exc}", file=sys.stderr)
        return 2
    from dragonfish.server.app import serve

    tools = [agent.registry.get(name) for name in agent.registry.names()]
    serve(
        agent.settings, agent.provider, args.port, [t for t in tools if t is not None], args.resume
    )
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    from dragonfish.platform.console import ensure_utf8_stdio

    ensure_utf8_stdio()
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["serve"]:
        return serve_main(argv[1:])
    args = build_parser().parse_args(argv)
    settings = load_settings(args)
    try:
        agent = build_agent(settings, args.demo)
    except ProviderError as exc:
        print(
            f"error: {exc}\nTip: try the interface offline with: dragonfish --demo", file=sys.stderr
        )
        return 2
    sessions = None
    resumed = None
    if not args.demo:
        from dragonfish.core.sessions import SessionBinding, SessionStore

        sessions = SessionBinding(SessionStore(settings.data_dir), agent)
        if args.resume:
            try:
                resumed = sessions.resume(args.resume)
            except KeyError as exc:
                print(f"error: {exc.args[0]}", file=sys.stderr)
                return 2
    if args.prompt:
        return run_headless(agent, args.prompt)

    from dragonfish.cli.app import App

    return App(agent, demo=args.demo, sessions=sessions).run(resumed)


if __name__ == "__main__":
    sys.exit(main())
