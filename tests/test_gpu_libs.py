"""The CUDA build of llama.cpp: finding NVIDIA's runtime wheels, and a clear error without them."""

from __future__ import annotations

import importlib.machinery
from pathlib import Path

import pytest

from dragonfish.platform import gpu_libs
from dragonfish.providers import local_llama
from dragonfish.providers.base import ProviderError


def make_site(tmp_path: Path) -> Path:
    site = tmp_path / "site-packages"
    for name in ("cuda_runtime", "cublas"):
        (site / "nvidia" / name / "bin").mkdir(parents=True)
    (site / "nvidia" / "cuda_runtime" / "include").mkdir()  # not a bin folder: ignored
    return site


def test_finds_the_cuda_wheel_folders(tmp_path):
    site = make_site(tmp_path)
    dirs = gpu_libs.cuda_dll_dirs([site, tmp_path / "missing"])
    assert dirs == [site / "nvidia" / "cublas" / "bin", site / "nvidia" / "cuda_runtime" / "bin"]


def test_registers_them_once_on_windows(monkeypatch, tmp_path):
    site = make_site(tmp_path)
    added: list[str] = []

    class Handle:
        def __init__(self, path: str) -> None:
            self.path = path

    def add(path: str) -> Handle:
        added.append(path)
        return Handle(path)

    monkeypatch.setattr(gpu_libs.sys, "platform", "win32")
    monkeypatch.setattr(gpu_libs.os, "add_dll_directory", add, raising=False)
    monkeypatch.setattr(gpu_libs, "_registered", [])
    gpu_libs.register_cuda_dll_dirs([site])
    gpu_libs.register_cuda_dll_dirs([site])  # again: nothing new
    assert sorted(added) == sorted(str(p) for p in gpu_libs.cuda_dll_dirs([site]))


def test_preloads_the_runtime_dlls_in_order(monkeypatch, tmp_path):
    """llama_cpp loads with winmode=0, which ignores add_dll_directory: the runtime must
    already be loaded (by full path) when ggml-cuda.dll asks for it."""
    site = make_site(tmp_path)
    for rel in (
        "cuda_runtime/bin/cudart64_12.dll",
        "cublas/bin/cublas64_12.dll",
        "cublas/bin/cublasLt64_12.dll",
    ):
        (site / "nvidia" / rel).write_bytes(b"")
    loaded: list[str] = []
    monkeypatch.setattr(gpu_libs.sys, "platform", "win32")
    monkeypatch.setattr(gpu_libs.os, "add_dll_directory", lambda p: p, raising=False)
    monkeypatch.setattr(
        gpu_libs.ctypes, "WinDLL", lambda p: loaded.append(Path(p).name), raising=False
    )
    monkeypatch.setattr(gpu_libs, "_registered", [])
    monkeypatch.setattr(gpu_libs, "_preloaded", {})
    gpu_libs.register_cuda_dll_dirs([site])
    gpu_libs.register_cuda_dll_dirs([site])  # loaded once only
    assert loaded == ["cudart64_12.dll", "cublasLt64_12.dll", "cublas64_12.dll"]


def test_does_nothing_elsewhere(monkeypatch, tmp_path):
    monkeypatch.setattr(gpu_libs.sys, "platform", "linux")
    assert gpu_libs.register_cuda_dll_dirs([make_site(tmp_path)]) == []


def fake_llama_package(tmp_path: Path, cuda: bool) -> importlib.machinery.ModuleSpec:
    package = tmp_path / "llama_cpp"
    (package / "lib").mkdir(parents=True)
    (package / "__init__.py").write_text("")
    if cuda:
        (package / "lib" / "ggml-cuda.dll").write_bytes(b"")
    return importlib.machinery.ModuleSpec("llama_cpp", None, origin=str(package / "__init__.py"))


def failing_import(name: str):
    raise RuntimeError(f"Failed to load shared library '{name}\\lib\\llama.dll'")


@pytest.fixture
def no_dll_dirs(monkeypatch):
    monkeypatch.setattr(gpu_libs, "register_cuda_dll_dirs", lambda: [])


def test_cuda_build_without_runtime_says_how_to_fix_it(monkeypatch, tmp_path, no_dll_dirs):
    spec = fake_llama_package(tmp_path, cuda=True)
    monkeypatch.setattr(local_llama.importlib.util, "find_spec", lambda name: spec)
    monkeypatch.setattr(local_llama.importlib, "import_module", failing_import)
    with pytest.raises(ProviderError, match="CUDA runtime") as info:
        local_llama.available()
    assert gpu_libs.CUDA_INSTALL in str(info.value)  # the fix
    assert gpu_libs.CPU_INSTALL in str(info.value)  # and the way back


def test_cpu_build_that_fails_to_load_is_just_unavailable(monkeypatch, tmp_path, no_dll_dirs):
    spec = fake_llama_package(tmp_path, cuda=False)
    monkeypatch.setattr(local_llama.importlib.util, "find_spec", lambda name: spec)
    monkeypatch.setattr(local_llama.importlib, "import_module", failing_import)
    assert local_llama.available() is False


def test_illegal_instruction_crash_is_recognised():
    crash = OSError(None, "Windows Error 0xc000001d")
    crash.winerror = -1073741795  # type: ignore[attr-defined]  # how ctypes reports it
    assert local_llama._is_illegal_instruction(crash)
    other = OSError(None, "other")
    other.winerror = 5  # type: ignore[attr-defined]
    assert not local_llama._is_illegal_instruction(other)
    assert not local_llama._is_illegal_instruction(OSError("no winerror"))


def test_cuda_command_installs_the_runtime():
    assert "--with" in gpu_libs.CUDA_INSTALL and "nvidia-cublas-cu12" in gpu_libs.CUDA_INSTALL
    assert "whl/cu124" in gpu_libs.CUDA_INSTALL
