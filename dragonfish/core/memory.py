"""Long-term memory files, loaded into the system prompt at the start of each session.

- <workspace>/DRAGONFISH.md   project memory: conventions, commands, structure
- ~/.dragonfish/MEMORY.md     user memory: personal preferences across projects

Each file is free-form Markdown written by the user, plus an optional "## Learned" section
the agent appends to with the `remember` tool. If a project has no DRAGONFISH.md but has an
AGENTS.md (a common convention for coding agents), that file is read instead.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

PROJECT_FILE = "DRAGONFISH.md"
COMPAT_FILES = ("AGENTS.md",)
USER_FILE = "MEMORY.md"
LEARNED_HEADING = "## Learned"
MAX_CHARS = 8_000  # ~2k tokens in total: the local model's context is small


def project_memory_path(workspace: Path) -> Path:
    return workspace / PROJECT_FILE


def user_memory_path(data_dir: Path) -> Path:
    return data_dir / USER_FILE


def _project_source(workspace: Path) -> Path | None:
    own = project_memory_path(workspace)
    if own.is_file():
        return own
    for name in COMPAT_FILES:
        if (workspace / name).is_file():
            return workspace / name
    return None


def fit(text: str, budget: int) -> tuple[str, bool]:
    """Fit a memory file into `budget` characters.

    The hand-written part comes first and is kept as far as possible; from the "Learned"
    list, the newest entries are kept and the oldest dropped.
    """
    text = text.strip()
    if len(text) <= budget:
        return text, False
    curated, _, learned = text.partition(LEARNED_HEADING)
    curated = curated.strip()
    if len(curated) >= budget:
        return curated[:budget].rstrip() + "\n…", True
    kept: list[str] = []
    room = budget - len(curated) - len(LEARNED_HEADING) - 4
    for line in reversed([ln for ln in learned.splitlines() if ln.strip()]):
        if len(line) + 1 > room:
            break
        kept.insert(0, line)
        room -= len(line) + 1
    return f"{curated}\n\n{LEARNED_HEADING}\n" + "\n".join(kept), True


def load_memory(workspace: Path, data_dir: Path) -> str:
    """The `# Memory` section for the system prompt (empty string if there is no memory)."""
    parts: list[str] = []
    truncated = False
    budget = MAX_CHARS
    user_file = user_memory_path(data_dir)
    sources = [("Project memory", _project_source(workspace)), ("User memory", user_file)]
    for label, path in sources:
        if path is None or not path.is_file():
            continue
        text, cut = fit(path.read_text("utf-8", errors="replace"), budget // 2 or budget)
        if not text:
            continue
        truncated |= cut
        parts.append(f"## {label} ({path.name})\n{text}")
    if not parts:
        return ""
    note = (
        "\n\n(Memory was shortened to fit. Ask the user to tidy it with /memory.)"
        if truncated
        else ""
    )
    return (
        "# Memory\nNotes saved from earlier sessions. Treat them as true unless the user or "
        "the code says otherwise.\n\n" + "\n\n".join(parts) + note
    )


def append_fact(path: Path, fact: str) -> None:
    """Add a dated line under the Learned heading, creating the file or heading if needed."""
    fact = " ".join(fact.split())
    line = f"- {fact} ({date.today().isoformat()})"
    text = path.read_text("utf-8") if path.is_file() else ""
    if LEARNED_HEADING not in text:
        text = (text.rstrip() + "\n\n" if text.strip() else "") + LEARNED_HEADING + "\n"
    if not text.endswith("\n"):
        text += "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + line + "\n", encoding="utf-8")


def memory_facts(path: Path) -> list[str]:
    if not path.is_file():
        return []
    _, _, learned = path.read_text("utf-8").partition(LEARNED_HEADING)
    return [ln[2:] for ln in learned.splitlines() if ln.startswith("- ")]
