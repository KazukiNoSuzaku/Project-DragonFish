"""llama.cpp engine: Qwen in GGUF format via llama-cpp-python, on any CPU (and a GPU when the
installed build has one: CUDA, Vulkan, Metal).

The prompt is rendered from the chat template stored inside the GGUF file, and tokenized by
llama.cpp itself, so token ids always match the model's vocabulary.
"""

from __future__ import annotations

import codecs
import importlib
import importlib.util
import queue
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from dragonfish.providers.base import Cancelled, ProviderError
from dragonfish.providers.chat_template import compile_template
from dragonfish.providers.local_base import END, LocalProvider, sampling


def _import_llama_cpp() -> Any:
    """Import llama_cpp, first pointing Windows at the CUDA runtime wheels (if installed).

    A CUDA build whose runtime is missing raises a ProviderError that says how to fix it,
    instead of llama_cpp's "Failed to load shared library llama.dll".
    """
    from dragonfish.platform.gpu_libs import register_cuda_dll_dirs

    register_cuda_dll_dirs()
    try:
        return importlib.import_module("llama_cpp")
    except (OSError, RuntimeError) as exc:  # the native library (or a DLL it needs) failed
        if _is_cuda_build():
            raise ProviderError(_cuda_runtime_missing()) from exc
        raise


def _is_cuda_build() -> bool:
    """Is the installed llama-cpp-python the CUDA build? Checked without importing it."""
    spec = importlib.util.find_spec("llama_cpp")
    if spec is None or not spec.origin:
        return False
    lib = Path(spec.origin).parent / "lib"
    return any(lib.glob("ggml-cuda.*")) or any(lib.glob("libggml-cuda.*"))


def _cuda_runtime_missing() -> str:
    from dragonfish.platform.gpu_libs import CPU_INSTALL, CUDA_INSTALL

    return (
        "The installed llama.cpp is the CUDA (NVIDIA GPU) build, but the CUDA runtime it needs "
        "(cudart64_12.dll, cublas64_12.dll) is not installed. In your Project-DragonFish "
        f"folder, either add the runtime:\n\n  {CUDA_INSTALL}\n\nor go back to the CPU build:"
        f"\n\n  {CPU_INSTALL}\n\nClose DragonFish before running either. (Installing NVIDIA's "
        "CUDA Toolkit 12.4 or newer also works.)"
    )


ILLEGAL_INSTRUCTION = 0xC000001D  # Windows STATUS_ILLEGAL_INSTRUCTION


def _is_illegal_instruction(exc: OSError) -> bool:
    code = getattr(exc, "winerror", None)
    return code is not None and code & 0xFFFFFFFF == ILLEGAL_INSTRUCTION


def _wrong_cpu_build() -> str:
    from dragonfish.platform.gpu_libs import CPU_INSTALL, CUDA_INSTALL

    command = CUDA_INSTALL if _is_cuda_build() else CPU_INSTALL
    return (
        "The installed llama.cpp was built for processor instructions this CPU doesn't have "
        "(usually AVX-512), so it crashed while loading the model. Reinstall the version "
        "DragonFish supports: close DragonFish, then in your Project-DragonFish folder run"
        f"\n\n  {command}"
    )


def available() -> bool:
    """Is llama.cpp installed and loadable? A CUDA build without its runtime raises instead,
    so the user gets the fix rather than "not installed"."""
    try:
        _import_llama_cpp()
    except (ImportError, OSError, RuntimeError):  # the native library failed to load
        return False
    return True


def gpu_offload_supported() -> bool:
    llama_cpp = _import_llama_cpp()
    return bool(llama_cpp.llama_supports_gpu_offload())


class LlamaCppProvider(LocalProvider):
    engine = "llamacpp"

    _llm: Any = None
    _template: Callable[..., str]

    # ------------------------------------------------------------- worker thread

    def _load(self, model_path: Path) -> None:
        from llama_cpp import Llama

        gpu_layers = self.settings.local_gpu_layers if gpu_offload_supported() else 0
        try:
            self._llm = Llama(
                model_path=str(model_path),
                n_ctx=self.context,
                n_gpu_layers=gpu_layers,
                verbose=False,
            )
        except OSError as exc:
            if _is_illegal_instruction(exc):
                raise ProviderError(_wrong_cpu_build()) from exc
            raise
        self._template = compile_template(self._llm.metadata.get("tokenizer.chat_template"))

    def _is_end(self, token: int) -> bool:
        import llama_cpp

        return bool(llama_cpp.llama_vocab_is_eog(self._llm._model.vocab, token))

    def _generate(
        self, tokens: list[int], max_new: int, out: queue.Queue[Any], cancel: threading.Event
    ) -> None:
        llm = self._llm
        try:
            # Reuse the cache only when this prompt extends everything it holds. (Rolling back
            # part of the cache is not possible for Qwen3.5's recurrent layers.)
            n = llm.n_tokens
            if 0 < n < len(tokens) and tokens[:n] == list(llm._input_ids):
                to_feed, reused = tokens[n:], n
            else:
                llm.reset()
                to_feed, reused = tokens, 0
            decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
            generated = 0
            finish = "stop"
            for token in llm.generate(to_feed, reset=False, **sampling(self.thinking)):
                if cancel.is_set():
                    out.put(Cancelled())
                    return
                if self._is_end(token):
                    break
                generated += 1
                text = decoder.decode(llm.detokenize([token], special=True))
                if text:
                    out.put(text)
                if generated >= max_new:
                    finish = "length"
                    break
            tail = decoder.decode(b"", final=True)
            if tail:
                out.put(tail)
            # The cache now holds the prompt plus every generated token except the last one
            # (llama.cpp evaluates a token only when asked for the next).
            out.put(("done", len(to_feed), reused, generated, finish))
        except Exception as exc:  # report errors to the agent instead of dying silently
            if llm is not None:
                llm.reset()
            out.put(ProviderError(f"Local model failed: {type(exc).__name__}: {exc}"))
        finally:
            out.put(END)

    # ------------------------------------------------------------------ prompting

    def render_prompt(
        self,
        system: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        trim_first: int = 0,
    ) -> str:
        return self._template(
            messages=self.qwen_messages(system, messages, trim_first),
            tools=self.qwen_tools(tools),
            add_generation_prompt=True,
            enable_thinking=self.thinking,
            bos_token="",
            eos_token="",
        )

    def encode(self, prompt: str) -> list[int]:
        return list(self._llm.tokenize(prompt.encode("utf-8"), add_bos=False, special=True))
