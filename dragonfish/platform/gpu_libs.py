"""Where GPU runtime libraries come from, so the CUDA build of llama.cpp can load.

The CUDA build of llama-cpp-python (`ggml-cuda.dll`) needs NVIDIA's CUDA runtime and cuBLAS
DLLs, which it does not include. llama-cpp-python only looks for them in `%CUDA_PATH%\\bin`,
i.e. the full CUDA Toolkit (about 3 GB). NVIDIA also publishes them as small PyPI wheels
(`nvidia-cuda-runtime-cu12`, `nvidia-cublas-cu12`), which install into
`site-packages/nvidia/<name>/bin`; this module loads them from there.

Linux finds those wheels' libraries through RPATHs and macOS has no CUDA, so elsewhere this
does nothing.
"""

from __future__ import annotations

import contextlib
import ctypes
import os
import site
import sys
import sysconfig
from pathlib import Path
from typing import Any

# The command that switches an editable install to the CUDA build of llama.cpp, with the CUDA
# runtime it needs. Run in the Project-DragonFish folder. Used by error messages; the desktop
# app (electron/platform/win32.cjs) and the README show the same command.
CUDA_INSTALL = (
    'uv tool install --editable ".[local]" --force --reinstall-package llama-cpp-python '
    "--index llama-cpp-cpu=https://abetlen.github.io/llama-cpp-python/whl/cu124 "
    '--with "nvidia-cuda-runtime-cu12==12.4.*" --with "nvidia-cublas-cu12==12.4.*"'
)
CPU_INSTALL = 'uv tool install --editable ".[local]" --force --reinstall-package llama-cpp-python'

_registered: list[Any] = []  # keep the handles: closing one removes its folder again
_preloaded: dict[str, Any] = {}  # loaded runtime DLLs, kept so they stay loaded


def _site_dirs() -> list[Path]:
    dirs = [sysconfig.get_paths()["purelib"], *site.getsitepackages()]
    return list(dict.fromkeys(Path(d) for d in dirs))


def cuda_dll_dirs(site_dirs: list[Path] | None = None) -> list[Path]:
    """The `nvidia/*/bin` folders installed by NVIDIA's CUDA wheels, if any."""
    found: list[Path] = []
    for base in site_dirs if site_dirs is not None else _site_dirs():
        nvidia = base / "nvidia"
        if nvidia.is_dir():
            found.extend(sorted(p for p in nvidia.glob("*/bin") if p.is_dir()))
    return found


# The runtime DLLs ggml-cuda.dll imports, in dependency order (cuBLAS needs cuBLASLt).
CUDA_DLLS = ("cudart64_12.dll", "cublasLt64_12.dll", "cublas64_12.dll")


def register_cuda_dll_dirs(site_dirs: list[Path] | None = None) -> list[Path]:
    """Make the CUDA wheels' DLLs available to llama.cpp. Safe to call repeatedly.

    llama-cpp-python loads its library with `winmode=0`, the legacy search order, which looks
    at PATH but ignores `os.add_dll_directory` folders. So the runtime DLLs are loaded here by
    full path: Windows then reuses the loaded copies for ggml-cuda.dll's imports, whatever
    the search order. The folders are also registered, for loaders that do use them.
    """
    if sys.platform != "win32":
        return []
    dirs = cuda_dll_dirs(site_dirs)
    done = {str(getattr(h, "path", "")) for h in _registered}
    for folder in dirs:
        if str(folder) not in done:
            _registered.append(os.add_dll_directory(str(folder)))
    for name in CUDA_DLLS:
        path = next((d / name for d in dirs if (d / name).is_file()), None)
        if path is not None and str(path) not in _preloaded:
            # A broken runtime is skipped: llama.cpp's own load then reports the problem.
            with contextlib.suppress(OSError):
                _preloaded[str(path)] = ctypes.WinDLL(str(path))
    return dirs
