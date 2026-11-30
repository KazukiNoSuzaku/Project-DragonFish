"""Which local model to run on this machine, and where its weights live.

Everything here is a table: a new model, size or weights format is a new row, not new code.
"""

from __future__ import annotations

import fnmatch
import io
import shutil
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dragonfish.core.config import Settings
from dragonfish.providers.base import ProviderError


@dataclass(frozen=True)
class Weights:
    repo: str  # Hugging Face repo id
    file: str | None  # one file inside the repo (GGUF), or None for the whole repo (MLX)
    size_gb: float  # download size


@dataclass(frozen=True)
class Tier:
    label: str
    context: int  # default context window, in tokens
    weights: dict[str, Weights]  # by format: "gguf", "mlx"


# Qwen3.5, 4-bit. Qwen3.5 mixes linear-attention layers with full attention, so its KV cache
# is small: even the 64k window of the 9B model needs only ~2 GB.
TIERS: dict[str, Tier] = {
    "0.8B": Tier(
        "0.8B",
        16384,
        {"gguf": Weights("unsloth/Qwen3.5-0.8B-GGUF", "Qwen3.5-0.8B-Q4_K_M.gguf", 0.53)},
    ),
    "2B": Tier(
        "2B",
        16384,
        {"gguf": Weights("unsloth/Qwen3.5-2B-GGUF", "Qwen3.5-2B-Q4_K_M.gguf", 1.28)},
    ),
    "4B": Tier(
        "4B",
        32768,
        {
            "gguf": Weights("unsloth/Qwen3.5-4B-GGUF", "Qwen3.5-4B-Q4_K_M.gguf", 2.74),
            "mlx": Weights("mlx-community/Qwen3.5-4B-MLX-4bit", None, 3.0),
        },
    ),
    "9B": Tier(
        "9B",
        65536,
        {
            "gguf": Weights("unsloth/Qwen3.5-9B-GGUF", "Qwen3.5-9B-Q4_K_M.gguf", 5.68),
            "mlx": Weights("mlx-community/Qwen3.5-9B-4bit", None, 6.0),
        },
    ),
}

# Which tier fits, by the kind of memory the model will run in. Rows: (at least N GB, tier),
# largest first; the first row that fits wins.
BUDGETS: dict[str, list[tuple[float, str]]] = {
    # Apple Silicon (MLX): unified memory, GPU speed.
    "apple_gpu": [(14, "9B"), (0, "4B")],
    # llama.cpp with layers on a dedicated GPU: by video memory.
    "gpu": [(7, "9B"), (3.5, "4B")],
    # llama.cpp on the CPU: by RAM, capped at 4B so replies stay usably fast.
    "cpu": [(11, "4B"), (7, "2B"), (0, "0.8B")],
}

DEFAULT_GGUF_PATTERN = "*Q4_K_M.gguf"  # for a --local-model repo given without a file


@dataclass(frozen=True)
class ModelChoice:
    repo: str
    file: str | None
    format: str  # "gguf" | "mlx"
    context: int
    size_gb: float | None  # None when unknown (a model the user picked)
    reason: str  # why this model, shown before downloading
    memory: str | None = None  # the budget it was sized for ("gpu", "cpu", ...); None = user's


def pick_tier(budget: str, memory_gb: float) -> str | None:
    for minimum, label in BUDGETS[budget]:
        if memory_gb >= minimum:
            return label
    return None


def choose(settings: Settings, fmt: str, budgets: list[tuple[str, float]]) -> ModelChoice:
    """The model to run. `budgets`: (kind, GB) pairs to try in order, e.g. [("gpu", 8)]."""
    if settings.local_model:  # the user chose
        return _user_choice(settings, fmt)
    for kind, memory_gb in budgets:
        label = pick_tier(kind, memory_gb)
        if label and fmt in TIERS[label].weights:
            weights = TIERS[label].weights[fmt]
            where = {"gpu": "video memory", "apple_gpu": "memory"}.get(kind, "RAM")
            return ModelChoice(
                repo=weights.repo,
                file=weights.file,
                format=fmt,
                context=settings.local_context or TIERS[label].context,
                size_gb=weights.size_gb,
                reason=f"picked for {memory_gb:g} GB of {where}",
                memory=kind,
            )
    smallest = next(t for t in TIERS.values() if fmt in t.weights)
    weights = smallest.weights[fmt]
    return ModelChoice(
        weights.repo,
        weights.file,
        fmt,
        settings.local_context or smallest.context,
        weights.size_gb,
        "the smallest model available",
    )


def _user_choice(settings: Settings, fmt: str) -> ModelChoice:
    """The model named in the settings, in the format this engine needs.

    A known model in the other format (e.g. the MLX default on a Windows PC) is swapped for
    the same size in this engine's format. A repo that is clearly the wrong format is refused
    here, before anything is downloaded.
    """
    repo = settings.local_model or ""
    known = _find_known(repo)
    if known:
        label, weights_fmt, weights = known
        tier = TIERS[label]
        if weights_fmt != fmt:
            if fmt not in tier.weights:
                raise ProviderError(
                    f"{repo} is in {weights_fmt.upper()} format, which the {fmt.upper()} engine "
                    f"on this machine cannot run, and there is no {fmt.upper()} version of the "
                    f"{label} model. Remove local_model to pick one automatically."
                )
            weights = tier.weights[fmt]
        return ModelChoice(
            repo=weights.repo,
            file=settings.local_model_file or weights.file,
            format=fmt,
            context=settings.local_context or tier.context,
            size_gb=weights.size_gb,
            reason=(
                "chosen in your settings"
                if weights.repo == repo
                else f"the {fmt.upper()} version of {repo}, the format this machine runs"
            ),
        )
    looks = _format_hint(repo)
    if looks and looks != fmt:
        raise ProviderError(
            f"{repo} looks like a {looks.upper()} model, but the engine on this machine needs "
            f"{fmt.upper()} weights. Choose a {fmt.upper()} repo (or remove local_model)."
        )
    return ModelChoice(
        repo=repo,
        file=settings.local_model_file,
        format=fmt,
        context=settings.local_context or 32768,
        size_gb=None,
        reason="chosen in your settings",
    )


def _format_hint(repo: str) -> str | None:
    name = repo.lower()
    if "gguf" in name:
        return "gguf"
    if "mlx" in name:
        return "mlx"
    return None


def _find_known(repo: str) -> tuple[str, str, Weights] | None:
    for label, tier in TIERS.items():
        for fmt, weights in tier.weights.items():
            if weights.repo.lower() == repo.lower():
                return label, fmt, weights
    return None


# ------------------------------------------------------------------------------ weights


def model_dir(settings: Settings, repo: str) -> Path:
    return settings.models_root / repo.split("/")[-1]


def find_weights(settings: Settings, choice: ModelChoice) -> Path | None:
    """The path to load (a GGUF file, or an MLX model folder), or None if not downloaded."""
    folder = model_dir(settings, choice.repo)
    if choice.format == "mlx":
        complete = (folder / "config.json").is_file() and any(folder.glob("*.safetensors"))
        return folder if complete else None
    if choice.file:
        path = folder / choice.file
        return path if path.is_file() else None
    ggufs = sorted(p for p in folder.glob("*.gguf") if not p.name.startswith("mmproj"))
    return ggufs[0] if ggufs else None


def _check_repo(choice: ModelChoice) -> None:
    """Refuse a repo without the weights this engine needs, by listing its files."""
    from huggingface_hub import list_repo_files

    files = list_repo_files(choice.repo)
    if choice.format == "mlx":
        ok = "config.json" in files and any(f.endswith(".safetensors") for f in files)
    elif choice.file:
        ok = choice.file in files
    else:
        ok = any(fnmatch.fnmatch(f, DEFAULT_GGUF_PATTERN) for f in files)
    if not ok:
        wanted = {
            "mlx": "MLX weights (config.json and .safetensors files)",
            "gguf": choice.file or f"a GGUF file matching {DEFAULT_GGUF_PATTERN}",
        }[choice.format]
        raise ProviderError(
            f"{choice.repo} doesn't contain {wanted}, so it can't run on this machine."
        )


SPACE_MARGIN_GB = 0.5  # left free after a download, so the PC itself does not run out

# Download progress: (bytes or files done, total or None, unit "B" or "files").
Progress = Callable[[int, int | None, str], None]


def check_free_space(settings: Settings, choice: ModelChoice) -> None:
    """Refuse a download that will not fit, before fetching anything."""
    if not choice.size_gb:
        return  # unknown size (a model the user named): let the download try
    folder = model_dir(settings, choice.repo)
    existing = next((p for p in (folder, *folder.parents) if p.exists()), None)
    if existing is None:
        return
    free_gb = shutil.disk_usage(existing).free / 1024**3
    # An interrupted download resumes, so the part already on disk is not needed again.
    partial_gb = sum(p.stat().st_size for p in folder.rglob("*.incomplete")) / 1024**3
    needed_gb = choice.size_gb - partial_gb + SPACE_MARGIN_GB
    if free_gb < needed_gb:
        drive = existing.anchor or str(existing)
        raise ProviderError(
            f"Not enough disk space for {choice.file or choice.repo}: it needs about "
            f"{needed_gb:.1f} GB and {drive} has {free_gb:.1f} GB free. Free some space, or "
            "choose another models folder (Settings in the desktop app, --models-dir in the CLI)."
        )


def _progress_bar(report: Progress) -> type:
    """A tqdm class for huggingface_hub that forwards progress to `report` (at most 4x/s)."""
    from huggingface_hub.utils import tqdm as hf_tqdm

    class ProgressBar(hf_tqdm):  # type: ignore[misc, valid-type]
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            kwargs["disable"] = False  # report even when progress bars are switched off
            kwargs["file"] = io.StringIO()  # nothing drawn: the report is the output
            super().__init__(*args, **kwargs)
            self._last = 0.0
            self._send()

        def _send(self) -> None:
            unit = "B" if self.unit == "B" else "files"
            total = int(self.total) if self.total else None
            report(int(self.n), total, unit)

        def update(self, n: float | None = 1) -> bool | None:
            result = super().update(n)
            now = time.monotonic()
            if now - self._last >= 0.25 or (self.total and self.n >= self.total):
                self._last = now
                self._send()
            return result

    return ProgressBar


def download(settings: Settings, choice: ModelChoice, progress: Progress | None = None) -> Path:
    """Download (resuming if interrupted) and return the path to load."""
    from huggingface_hub import hf_hub_download, snapshot_download

    folder = model_dir(settings, choice.repo)
    check_free_space(settings, choice)
    _check_repo(choice)  # before downloading: a wrong-format repo could be many GB
    extra: dict[str, Any] = {"tqdm_class": _progress_bar(progress)} if progress else {}
    if choice.format == "gguf" and choice.file:
        hf_hub_download(choice.repo, choice.file, local_dir=str(folder), **extra)
    elif choice.format == "gguf":
        snapshot_download(
            choice.repo, local_dir=str(folder), allow_patterns=[DEFAULT_GGUF_PATTERN], **extra
        )
    else:
        snapshot_download(choice.repo, local_dir=str(folder), **extra)
    path = find_weights(settings, choice)
    if path is None:
        raise ProviderError(
            f"No model weights found in {choice.repo}"
            + ("" if choice.file else f" matching {DEFAULT_GGUF_PATTERN}")
        )
    return path
