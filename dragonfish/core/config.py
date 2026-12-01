"""Settings: defaults <- ~/.dragonfish/config.toml <- command-line flags."""

from __future__ import annotations

import os
import shutil
import subprocess
import tomllib
from dataclasses import dataclass, field, fields, replace
from datetime import date
from importlib import resources
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from dragonfish.platform.detect import current, is_store_stub

EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")
PERMISSION_MODES = ("ask", "auto-edit", "yolo")
LOCAL_ENGINES = ("auto", "mlx", "llamacpp")


class ConfigError(ValueError):
    """Raised for invalid configuration values."""


def _default_data_dir() -> Path:
    return Path(os.environ.get("DRAGONFISH_HOME", Path.home() / ".dragonfish"))


DEFAULT_LOCAL_CONTEXT = 32_768  # until a model is chosen (start_local fills in its own)


@dataclass(frozen=True)
class Settings:
    model: str = "claude-opus-5-5"
    effort: str = "high"  # Opus 5.5 defaults to "medium"; coding work benefits from "high".
    max_tokens: int = 64000  # Safe because every request streams.
    workspace: Path = field(default_factory=Path.cwd)
    permission_mode: str = "ask"
    max_iterations: int = 60  # Hard stop for runaway loops.
    refusal_fallback: bool = True  # Server-side fallback model when a request is refused.
    data_dir: Path = field(default_factory=_default_data_dir)
    # Local open model, run in-process. Used when provider == "local".
    provider: str = "local"  # local (Qwen, the default) | anthropic (only via config.toml)
    local_engine: str = "auto"  # auto | mlx (Apple Silicon) | llamacpp (everything else)
    local_model: str | None = None  # Hugging Face repo id; None = sized to this machine
    local_model_file: str | None = None  # GGUF file inside the repo (llama.cpp only)
    # Where downloaded models live; None = <data_dir>/models. Lets a PC with a small C: drive
    # keep the multi-GB weights on another drive.
    models_dir: Path | None = None
    # Why this model was chosen ("picked for 16 GB of RAM"). Filled in when the model starts;
    # shown by the desktop app. Not a config-file key.
    local_model_reason: str | None = None
    local_context: int | None = None  # tokens; None = the chosen model's default
    # llama.cpp layers on the GPU: -1 = auto (all, if the model was sized for a measured GPU;
    # otherwise none), or an exact number of layers (0 = CPU only).
    local_gpu_layers: int = -1
    local_max_tokens: int = 8192
    local_keep_tool_results: int = 6  # newest tool results kept in full when trimming
    compact_at_tokens: int = 150_000  # Claude: summarize the conversation past this size

    @property
    def compact_threshold(self) -> int:
        """Context size (tokens) at which the conversation is summarized."""
        if self.provider == "local":
            return int((self.local_context or DEFAULT_LOCAL_CONTEXT) * 0.7)
        return self.compact_at_tokens

    @property
    def tool_output_limit(self) -> int:
        """Characters of tool output sent to the model. Small context windows get less."""
        return 8_000 if self.provider == "local" else 30_000

    @property
    def display_model(self) -> str:
        if self.provider == "local":
            name = (self.local_model or "auto").split("/")[-1].removesuffix("-GGUF")
            return f"{name} (local)"
        return self.model

    def __post_init__(self) -> None:
        if self.effort not in EFFORT_LEVELS:
            raise ConfigError(f"effort must be one of {EFFORT_LEVELS}, got {self.effort!r}")
        if self.permission_mode not in PERMISSION_MODES:
            raise ConfigError(
                f"permission mode must be one of {PERMISSION_MODES}, got {self.permission_mode!r}"
            )
        if self.provider not in ("anthropic", "local"):
            raise ConfigError(f"provider must be 'anthropic' or 'local', got {self.provider!r}")
        if self.local_engine not in LOCAL_ENGINES:
            raise ConfigError(
                f"local_engine must be one of {LOCAL_ENGINES}, got {self.local_engine!r}"
            )
        if self.max_iterations < 1:
            raise ConfigError("max_iterations must be at least 1")
        # Normalise the workspace once so every path check compares resolved paths.
        object.__setattr__(self, "workspace", Path(self.workspace).expanduser().resolve())
        object.__setattr__(self, "data_dir", Path(self.data_dir).expanduser())
        if self.models_dir is not None:
            object.__setattr__(self, "models_dir", Path(self.models_dir).expanduser())

    @property
    def models_root(self) -> Path:
        """The folder that holds one subfolder per downloaded model."""
        return self.models_dir or self.data_dir / "models"


_FILE_KEYS = {f.name for f in fields(Settings)} - {"local_model_reason"}
_PATH_KEYS = {"workspace", "data_dir", "models_dir"}


def _read_config_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    with path.open("rb") as fh:
        raw = tomllib.load(fh)
    unknown = set(raw) - _FILE_KEYS
    if unknown:
        raise ConfigError(f"unknown keys in {path}: {', '.join(sorted(unknown))}")
    return {k: Path(v) if k in _PATH_KEYS else v for k, v in raw.items()}


def load_settings(args: Any = None, *, config_file: Path | None = None) -> Settings:
    """Build Settings from defaults, the optional config file, and parsed CLI args."""
    base = Settings()
    load_dotenv(base.data_dir / ".env")  # global secrets
    load_dotenv()  # project/cwd .env (searched upwards); does not override existing env vars

    overrides = _read_config_file(config_file or base.data_dir / "config.toml")
    if args is not None:
        cli = {
            "model": getattr(args, "model", None),
            "effort": getattr(args, "effort", None),
            "permission_mode": getattr(args, "mode", None),
            "workspace": getattr(args, "workspace", None),
            "provider": "local" if getattr(args, "local", False) else None,
            "local_model": getattr(args, "local_model", None),
            "models_dir": getattr(args, "models_dir", None),
        }
        overrides.update({k: v for k, v in cli.items() if v is not None})
    return replace(base, **overrides)


def load_system_prompt(settings: Settings) -> str:
    """Render the system prompt. Kept stable for a whole session so prompt caching works."""
    template = resources.files("dragonfish.prompts").joinpath("system.md").read_text("utf-8")
    return template.format(
        workspace=settings.workspace,
        os=current().describe(),
        date=date.today().isoformat(),
        shell=_shell_hint(),
        tooling=detect_tooling(settings.workspace),
    ).rstrip() + _memory_section(settings)


def _memory_section(settings: Settings) -> str:
    from dragonfish.core.memory import load_memory

    memory = load_memory(settings.workspace, settings.data_dir)
    return f"\n\n{memory}\n" if memory else "\n"


def _shell_hint() -> str:
    from dragonfish.platform.shell import ShellNotFound, find_shell

    try:
        return find_shell().prompt_hint
    except ShellNotFound:
        return "- Shell: none found; the command tool will report how to install one."


def detect_tooling(workspace: Path) -> str:
    """Describe the Python tooling the agent's shell will see, so it picks working commands."""
    from dragonfish.tools.shell import build_env  # same PATH as the shell tool

    search_path = build_env(workspace)["PATH"]
    lines = []
    if shutil.which("uv", path=search_path):
        lines.append(
            "- `uv` is installed. Prefer it for Python projects: `uv init --bare`, "
            "`uv add pytest`, `uv run pytest -q` (concise output), `uv run python app.py`."
        )
    for name in current().python_names:
        python = shutil.which(name, path=search_path)
        if not python or is_store_stub(python):  # a Store alias is not a real Python
            continue
        try:
            version = subprocess.run(
                [python, "--version"], capture_output=True, text=True, timeout=5
            ).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            version = "unknown version"
        lines.append(f"- `{name}` on PATH is {version or 'unknown version'}.")
        break
    return "\n".join(lines) or "- No Python tooling detected."
