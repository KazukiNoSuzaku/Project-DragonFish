"""Model downloads for the desktop app: the models folder, free space, and progress reports."""

from __future__ import annotations

import argparse
import subprocess
from collections import namedtuple
from pathlib import Path

import pytest

from dragonfish.core.config import Settings, load_settings
from dragonfish.platform import detect
from dragonfish.providers import local_models
from dragonfish.providers.base import ProviderError
from dragonfish.providers.local_models import ModelChoice

GB = 1024**3
Usage = namedtuple("Usage", "total used free")


def gguf_choice(size_gb: float | None = 2.0) -> ModelChoice:
    return ModelChoice("org/Some-GGUF", "some.gguf", "gguf", 4096, size_gb, "test")


# --- models folder ------------------------------------------------------------------------


def test_models_dir_defaults_to_the_data_dir(tmp_path):
    settings = Settings(data_dir=tmp_path)
    assert local_models.model_dir(settings, "org/Repo-GGUF") == tmp_path / "models" / "Repo-GGUF"


def test_models_dir_can_be_moved(tmp_path):
    other = tmp_path / "D-drive" / "models"
    settings = Settings(data_dir=tmp_path, models_dir=other)
    assert local_models.model_dir(settings, "org/Repo-GGUF") == other / "Repo-GGUF"


def test_models_dir_flag(tmp_path):
    args = argparse.Namespace(models_dir=tmp_path / "m")
    settings = load_settings(args, config_file=tmp_path / "missing.toml")
    assert settings.models_root == tmp_path / "m"


def test_model_reason_is_not_a_config_file_key(tmp_path):
    config = tmp_path / "config.toml"
    config.write_text('local_model_reason = "x"\n')
    with pytest.raises(ValueError, match="unknown keys"):
        load_settings(config_file=config)


# --- free space ---------------------------------------------------------------------------


def test_refuses_a_download_that_will_not_fit(monkeypatch, tmp_path):
    monkeypatch.setattr(local_models.shutil, "disk_usage", lambda p: Usage(100 * GB, 0, 1 * GB))
    with pytest.raises(ProviderError, match="Not enough disk space"):
        local_models.check_free_space(Settings(data_dir=tmp_path), gguf_choice(2.0))


def test_allows_a_download_that_fits(monkeypatch, tmp_path):
    monkeypatch.setattr(local_models.shutil, "disk_usage", lambda p: Usage(100 * GB, 0, 10 * GB))
    local_models.check_free_space(Settings(data_dir=tmp_path), gguf_choice(2.0))


def test_a_partial_download_counts_towards_the_space(monkeypatch, tmp_path):
    settings = Settings(data_dir=tmp_path)
    partial = local_models.model_dir(settings, "org/Some-GGUF") / ".cache" / "x.incomplete"
    partial.parent.mkdir(parents=True)
    with partial.open("wb") as fh:  # sparse: 1.8 GB on paper, nothing on disk
        fh.truncate(int(1.8 * GB))
    # 2.0 GB model, 1.8 GB already here: 0.2 + 0.5 margin = 0.7 GB needed, 1 GB free.
    monkeypatch.setattr(local_models.shutil, "disk_usage", lambda p: Usage(100 * GB, 0, 1 * GB))
    local_models.check_free_space(settings, gguf_choice(2.0))


def test_unknown_size_is_not_checked(monkeypatch, tmp_path):
    monkeypatch.setattr(local_models.shutil, "disk_usage", lambda p: Usage(1, 1, 0))
    local_models.check_free_space(Settings(data_dir=tmp_path), gguf_choice(None))


# --- progress -----------------------------------------------------------------------------


def test_progress_bar_reports_bytes_and_the_end():
    reports: list[tuple[int, int | None, str]] = []
    bar = local_models._progress_bar(lambda *r: reports.append(r))(total=100, unit="B")
    bar.update(40)
    bar.update(60)
    bar.close()
    assert reports[0] == (0, 100, "B")  # reported as soon as it starts
    assert reports[-1] == (100, 100, "B")  # and always at the end, despite throttling


def test_progress_bar_reports_other_units_as_files():
    reports: list[tuple[int, int | None, str]] = []
    bar = local_models._progress_bar(lambda *r: reports.append(r))(total=3)
    bar.update(3)
    bar.close()
    assert reports[-1] == (3, 3, "files")


def test_download_passes_progress_to_huggingface(monkeypatch, tmp_path):
    import huggingface_hub

    settings = Settings(data_dir=tmp_path)
    choice = gguf_choice(0.001)

    def fake_hf_hub_download(repo, file, local_dir, tqdm_class=None):
        bar = tqdm_class(total=10, unit="B")
        bar.update(10)
        bar.close()
        (Path(local_dir) / file).parent.mkdir(parents=True, exist_ok=True)
        (Path(local_dir) / file).write_bytes(b"gguf")
        return str(Path(local_dir) / file)

    monkeypatch.setattr(huggingface_hub, "hf_hub_download", fake_hf_hub_download)
    monkeypatch.setattr(local_models, "_check_repo", lambda choice: None)
    reports: list[tuple[int, int | None, str]] = []
    path = local_models.download(settings, choice, lambda *r: reports.append(r))
    assert path.name == "some.gguf"
    assert reports[-1] == (10, 10, "B")


# --- GPU detection ------------------------------------------------------------------------


def test_nvidia_gpu_picks_the_largest(monkeypatch):
    detect.nvidia_gpu.cache_clear()
    monkeypatch.setattr(detect.shutil, "which", lambda name: "nvidia-smi")
    out = "NVIDIA GeForce GT 1030, 2048\nNVIDIA GeForce RTX 4060 Laptop GPU, 8188\n"
    monkeypatch.setattr(
        detect.subprocess,
        "run",
        lambda *a, **k: subprocess.CompletedProcess(a, 0, stdout=out, stderr=""),
    )
    try:
        assert detect.nvidia_gpu() == ("NVIDIA GeForce RTX 4060 Laptop GPU", 8.0)
        assert detect.nvidia_vram_gb() == 8.0
    finally:
        detect.nvidia_gpu.cache_clear()


def test_no_nvidia_driver_means_no_gpu(monkeypatch):
    detect.nvidia_gpu.cache_clear()
    monkeypatch.setattr(detect.shutil, "which", lambda name: None)
    try:
        assert detect.nvidia_gpu() is None
        assert detect.nvidia_vram_gb() == 0.0
    finally:
        detect.nvidia_gpu.cache_clear()
