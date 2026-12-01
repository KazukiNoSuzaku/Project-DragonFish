"""What machine are we on? OS, CPU, memory, and the OS conventions the tools depend on."""

from __future__ import annotations

import functools
import platform
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class PlatformInfo:
    system: str  # "windows" | "darwin" | "linux" | other lowercase platform.system()
    machine: str  # normalised CPU architecture: "arm64" | "x86_64" | ...
    ram_gb: float  # total physical memory (0.0 if it could not be read)

    @property
    def is_windows(self) -> bool:
        return self.system == "windows"

    @property
    def is_apple_silicon(self) -> bool:
        return self.system == "darwin" and self.machine == "arm64"

    @property
    def venv_bin_dir(self) -> str:
        """The folder inside a virtualenv that holds its executables."""
        return "Scripts" if self.is_windows else "bin"

    @property
    def python_names(self) -> tuple[str, ...]:
        """Python command names to look for, most conventional first."""
        return ("python", "python3") if self.is_windows else ("python3", "python")

    def describe(self) -> str:
        return f"{platform.system()} {platform.release()} ({platform.machine()})"


_ARCH_ALIASES = {"amd64": "x86_64", "x64": "x86_64", "aarch64": "arm64"}


@functools.cache
def current() -> PlatformInfo:
    machine = platform.machine().lower()
    return PlatformInfo(
        system=_system_name(),
        machine=_ARCH_ALIASES.get(machine, machine),
        ram_gb=total_ram_gb(),
    )


def _system_name() -> str:
    if sys.platform == "win32":
        return "windows"
    return platform.system().lower()


def total_ram_gb() -> float:
    try:
        import psutil
    except ImportError:  # psutil is a dependency, but never let detection crash the app
        return 0.0
    return round(psutil.virtual_memory().total / 1024**3, 1)


@functools.cache
def nvidia_gpu() -> tuple[str, float] | None:
    """(name, memory in GB) of the NVIDIA GPU with the most memory, or None (no GPU or driver)."""
    smi = shutil.which("nvidia-smi")
    if not smi:
        return None
    try:
        out = subprocess.run(
            [smi, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    gpus = []
    for line in out.splitlines():
        name, _, memory = line.rpartition(",")
        if name.strip() and memory.strip().isdigit():
            gpus.append((name.strip(), round(int(memory) / 1024, 1)))
    return max(gpus, key=lambda gpu: gpu[1]) if gpus else None


def nvidia_vram_gb() -> float:
    """Memory of the largest NVIDIA GPU, or 0.0 when there is none (or no driver tools)."""
    gpu = nvidia_gpu()
    return gpu[1] if gpu else 0.0


def is_store_stub(path: str | Path) -> bool:
    """True for Windows' app-execution aliases in WindowsApps that don't really run anything.

    On a fresh Windows install, WindowsApps holds python.exe/python3.exe aliases that only
    open the Microsoft Store, and bash.exe that starts WSL. But Python installed from the
    Store runs through the same folder, so a Python found there is tried before it is
    rejected. Anything else in WindowsApps (bash.exe: WSL) is never used.
    """
    parts = {p.lower() for p in Path(path).parts}
    if "windowsapps" not in parts:
        return False
    if Path(path).stem.lower().startswith("python"):
        return not _runs(str(path))
    return True


@functools.cache
def _runs(executable: str) -> bool:
    """Does `executable --version` work? (A Store stub fails or prints nothing.)"""
    try:
        result = subprocess.run(
            [executable, "--version"], capture_output=True, text=True, timeout=5
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return result.returncode == 0 and bool((result.stdout + result.stderr).strip())


def to_native_path(path: str) -> str:
    """Translate Git-Bash style drive paths (/c/Users/...) to native ones (C:/Users/...).

    Models working through Git Bash see `pwd` print /c/..., and then use that form in file
    tools. Everywhere other than Windows this returns the path unchanged.
    """
    if not current().is_windows:
        return path
    match = re.match(r"^/(?:mnt/)?([a-zA-Z])(/.*)?$", path)
    if not match:
        return path
    drive = f"{match.group(1).upper()}:"
    if not _drive_exists(drive):  # e.g. "/d/main.py" meaning a folder named d, not D:
        return path
    return f"{drive}{match.group(2) or '/'}"


def _drive_exists(drive: str) -> bool:
    return Path(f"{drive}/").exists()
