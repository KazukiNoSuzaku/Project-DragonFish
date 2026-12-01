"""What the desktop app shows about this machine: the model's reason, the GPU and the shell.

Every probe here is best-effort: a missing driver tool or engine gives "unknown", never an
error, because this only feeds Settings and a one-time tip.
"""

from __future__ import annotations

import functools
from typing import Any

from dragonfish.core.config import Settings
from dragonfish.platform.detect import current, nvidia_gpu


def machine_info(settings: Settings) -> dict[str, Any]:
    return {
        "os": current().system,
        "model_reason": settings.local_model_reason,
        "models_dir": str(settings.models_root),
        "gpu": gpu_info(settings),
        "shell": shell_info(),
    }


def gpu_info(settings: Settings) -> dict[str, Any]:
    """The GPU, whether the engine can use it, and whether the model is on it now.

    `cuda_hint`: an NVIDIA GPU is present but the installed llama.cpp build is CPU-only, so
    the app suggests reinstalling the CUDA build.
    """
    if settings.local_engine == "mlx":  # Apple Silicon: always on the GPU
        return {
            "name": "Apple GPU",
            "vram_gb": None,
            "offload": True,
            "in_use": True,
            "cuda_hint": False,
        }
    gpu = nvidia_gpu()
    offload = _llama_gpu_offload()
    in_use = offload and settings.local_gpu_layers != 0 and settings.provider == "local"
    return {
        "name": gpu[0] if gpu else None,
        "vram_gb": gpu[1] if gpu else None,
        "offload": offload,
        "in_use": in_use,
        "cuda_hint": bool(gpu) and not offload,
    }


@functools.cache
def _llama_gpu_offload() -> bool:
    try:
        from dragonfish.providers import local_llama

        return local_llama.available() and local_llama.gpu_offload_supported()
    except Exception:  # an engine that fails to load is "no GPU support", not a crash
        return False


def shell_info() -> dict[str, Any]:
    """The shell the agent's command tool uses (Git Bash, PowerShell, bash), if any."""
    from dragonfish.platform.shell import ShellNotFound, find_shell

    try:
        shell = find_shell()
    except ShellNotFound:
        return {"name": None, "label": None}
    return {"name": shell.name, "label": shell.label}
