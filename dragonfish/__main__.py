"""Command-line entry point: `dragonfish`."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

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
        help="run a local open model (Qwen via MLX, Apple Silicon) instead of Claude",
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
        help="Hugging Face MLX model id (default: mlx-community/Qwen3.5-9B-4bit)",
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
        provider = _start_local(settings, interactive)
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


def _start_local(settings: Settings, interactive: bool = True) -> Provider:
    """Load the local model, downloading it first if needed.

    Interactive (the CLI) asks before downloading. Non-interactive (`dragonfish serve`, started
    by the desktop app, where the user picked the model in Settings) downloads straight away
    and reports progress as JSON status lines on stdout.
    """
    from rich.console import Console

    from dragonfish.providers import local_mlx

    console = Console(stderr=True)
    if not local_mlx.mlx_available():
        raise ProviderError(
            "Local models need the MLX extra (Apple Silicon only). Install it with: "
            "uv sync --extra local"
        )
    if not local_mlx.is_downloaded(settings) and not interactive:
        _status(f"Downloading {settings.local_model} (first use only; this can take a while)…")
        local_mlx.download_model(settings)
    if not local_mlx.is_downloaded(settings):
        target = local_mlx.model_dir(settings)
        console.print(
            f"[bold]{settings.local_model}[/] is not downloaded yet (about 6 GB).\n"
            f"It will be saved to {target}."
        )
        if console.input("Download it now? [Y/n] ").strip().lower() not in ("", "y", "yes"):
            raise ProviderError("Local model not downloaded.")
        local_mlx.download_model(settings)
    if not interactive:
        _status(f"Loading {settings.display_model} into memory…")
        return local_mlx.LocalMLXProvider(settings)
    with console.status(f"Loading {settings.display_model} into memory…", spinner="dots"):
        return local_mlx.LocalMLXProvider(settings)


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
    serve(settings, agent.provider, args.port, [t for t in tools if t is not None], args.resume)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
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
