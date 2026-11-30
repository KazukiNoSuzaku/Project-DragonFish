"""Memory: saved sessions, memory files, the remember tool, and summarization."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from conftest import make_tool

from dragonfish.core.agent import Agent
from dragonfish.core.compaction import CONTINUE_PREFIX, SUMMARY_REQUEST
from dragonfish.core.config import Settings, load_system_prompt
from dragonfish.core.events import AgentNotice, Compacted, TurnFinished, Usage
from dragonfish.core.memory import (
    LEARNED_HEADING,
    MAX_CHARS,
    append_fact,
    fit,
    load_memory,
    memory_facts,
)
from dragonfish.core.permissions import Decision, PermissionGate
from dragonfish.core.sessions import SessionBinding, SessionStore, to_jsonable
from dragonfish.providers.mock import MockProvider, mock_turn
from dragonfish.tools.base import Permission, ToolContext
from dragonfish.tools.memory import REMEMBER_TOOL
from dragonfish.tools.registry import Registry


@pytest.fixture
def ws(tmp_path: Path) -> Path:
    root = (tmp_path / "project").resolve()
    root.mkdir()
    return root


@pytest.fixture
def home(tmp_path: Path) -> Path:
    return tmp_path / "home"


def make_agent(ws, home, turns, tools=(), **settings) -> Agent:
    s = Settings(workspace=ws, data_dir=home, **settings)
    return Agent(MockProvider(turns), Registry(list(tools)), PermissionGate("yolo"), s, "sys")


# --- sessions -----------------------------------------------------------------------------


def test_session_saved_after_each_turn_and_resumed(ws, home):
    agent = make_agent(ws, home, [mock_turn("Hi there!"), mock_turn("Second answer.")])
    binding = SessionBinding(SessionStore(home), agent)
    list(agent.run("build a calculator please"))

    store = SessionStore(home)
    [meta] = store.list(ws)
    assert meta.title == "build a calculator please" and meta.message_count == 2

    # A fresh agent resumes the conversation and continues it.
    agent2 = make_agent(ws, home, [mock_turn("Continuing.")])
    binding2 = SessionBinding(store, agent2)
    loaded = binding2.resume("latest")
    assert loaded.meta.id == binding.meta.id
    assert [m["role"] for m in agent2.messages] == ["user", "assistant"]
    list(agent2.run("next step"))
    assert store.load(meta.id).meta.message_count == 4


def test_empty_sessions_are_not_saved(ws, home):
    agent = make_agent(ws, home, [])
    SessionBinding(SessionStore(home), agent).save()
    assert SessionStore(home).list() == []


def test_sessions_are_listed_per_workspace_and_found_by_prefix_or_number(ws, home, tmp_path):
    store = SessionStore(home)
    other = (tmp_path / "other").resolve()
    a = store.new(ws, "m")
    store.save(a, [{"role": "user", "content": "first"}])
    b = store.new(other, "m")
    b.id = "zzz-other"
    store.save(b, [{"role": "user", "content": "elsewhere"}])
    assert [m.id for m in store.list(ws)] == [a.id]
    assert store.find("1", ws).id == a.id
    assert store.find("zzz").id == "zzz-other"
    with pytest.raises(KeyError):
        store.find("nope")


def test_start_new_keeps_old_session(ws, home):
    agent = make_agent(ws, home, [mock_turn("a"), mock_turn("b")])
    binding = SessionBinding(SessionStore(home), agent)
    list(agent.run("one"))
    first = binding.meta.id
    binding.start_new()
    assert agent.messages == [] and binding.meta.id != first
    list(agent.run("two"))
    assert len(SessionStore(home).list(ws)) == 2


def test_sdk_objects_are_serialized():
    class Block:
        def model_dump(self, mode, exclude_none):
            return {"type": "thinking", "thinking": "", "signature": "sig"}

    data = to_jsonable([{"role": "assistant", "content": [Block()]}])
    assert json.dumps(data) and data[0]["content"][0]["signature"] == "sig"


def test_unreadable_session_file_is_skipped(ws, home):
    store = SessionStore(home)
    store.dir.mkdir(parents=True)
    (store.dir / "broken.json").write_text("{not json")
    assert store.list() == []


# --- memory files -------------------------------------------------------------------------


def test_memory_loaded_into_system_prompt(ws, home):
    (ws / "DRAGONFISH.md").write_text("Run tests with `uv run pytest -q`.\n")
    home.mkdir()
    (home / "MEMORY.md").write_text("The user prefers type hints.\n")
    prompt = load_system_prompt(Settings(workspace=ws, data_dir=home))
    assert "# Memory" in prompt
    assert "uv run pytest -q" in prompt and "prefers type hints" in prompt


def test_no_memory_section_without_files(ws, home):
    assert load_memory(ws, home) == ""
    assert "# Memory\nNotes" not in load_system_prompt(Settings(workspace=ws, data_dir=home))


def test_agents_md_is_read_when_no_dragonfish_md(ws, home):
    (ws / "AGENTS.md").write_text("Use pnpm, not npm.")
    assert "Use pnpm" in load_memory(ws, home)
    (ws / "DRAGONFISH.md").write_text("Own memory wins.")
    out = load_memory(ws, home)
    assert "Own memory wins" in out and "pnpm" not in out


def test_append_fact_creates_learned_section(ws):
    path = ws / "DRAGONFISH.md"
    path.write_text("# My project\nHand-written notes.")
    append_fact(path, "Tests live in tests/")
    append_fact(path, "Uses   uv\n for deps")
    text = path.read_text()
    assert text.startswith("# My project") and text.count(LEARNED_HEADING) == 1
    assert [f.rsplit(" (", 1)[0] for f in memory_facts(path)] == [
        "Tests live in tests/",
        "Uses uv for deps",
    ]


def test_fit_keeps_curated_text_and_newest_facts():
    learned = "\n".join(f"- fact number {i}" for i in range(100))
    text = f"Curated notes.\n\n{LEARNED_HEADING}\n{learned}"
    out, cut = fit(text, 300)
    assert cut and out.startswith("Curated notes.") and len(out) <= 300
    assert "fact number 99" in out and "fact number 0\n" not in out


def test_memory_respects_total_cap(ws, home):
    (ws / "DRAGONFISH.md").write_text("x" * 50_000)
    out = load_memory(ws, home)
    assert len(out) < MAX_CHARS + 500 and "shortened" in out


# --- remember tool ------------------------------------------------------------------------


def test_remember_project_and_user(ws, home):
    ctx = ToolContext(ws, data_dir=home)
    REMEMBER_TOOL.run({"fact": "Entry point is app.py"}, ctx)
    REMEMBER_TOOL.run({"fact": "Prefers short answers", "scope": "user"}, ctx)
    assert "Entry point is app.py" in (ws / "DRAGONFISH.md").read_text()
    assert "Prefers short answers" in (home / "MEMORY.md").read_text()


def test_remember_needs_approval_and_is_guarded_against_injection():
    gate = PermissionGate("ask")
    assert gate.check(REMEMBER_TOOL, {})[0] is Decision.ASK
    gate.set_mode("yolo")
    assert gate.check(REMEMBER_TOOL, {})[0] is Decision.ALLOW
    gate.tainted = True  # web content entered the conversation
    decision, reason = gate.check(REMEMBER_TOOL, {})
    assert decision is Decision.ASK and "plant instructions" in reason


def test_agent_remembers_across_sessions(ws, home):
    agent = make_agent(
        ws,
        home,
        [
            mock_turn(None, [("remember", {"fact": "Calculator uses a recursive descent parser"})]),
            mock_turn("Noted."),
        ],
        [REMEMBER_TOOL],
    )
    list(agent.run("remember how the parser works"))
    next_session_prompt = load_system_prompt(agent.settings)
    assert "recursive descent parser" in next_session_prompt


# --- summarization ------------------------------------------------------------------------


def test_auto_compaction_when_context_is_full(ws, home):
    big = Usage(input_tokens=200_000, output_tokens=10)
    agent = make_agent(
        ws,
        home,
        [
            mock_turn(None, [("look", {"x": "a"})], usage=big),  # context now over the limit
            mock_turn("## Task\nBuild it.\n## Next steps\nRun tests."),  # the summary
            mock_turn("Done after summary."),
        ],
        [make_tool("look", Permission.READ)],
    )
    events = list(agent.run("build it"))
    compacted = [e for e in events if isinstance(e, Compacted)]
    assert len(compacted) == 1 and compacted[0].tokens_before == 200_010
    assert events[-1] == TurnFinished("end_turn")

    # The summary request was sent with the full history, ending with the request text.
    summary_req = agent.provider.requests[1]["messages"]
    assert summary_req[-1]["content"][-1]["text"] == SUMMARY_REQUEST
    # The next request started from the summary, not the old history.
    after = agent.provider.requests[2]["messages"]
    assert after[0]["content"][0]["text"].startswith(CONTINUE_PREFIX)
    assert "Build it." in after[0]["content"][0]["text"]
    # Old history is archived, not lost.
    assert agent.archived[0]["content"][0]["text"] == "build it"


def test_manual_compact(ws, home):
    agent = make_agent(ws, home, [mock_turn("first answer"), mock_turn("## Task\nSummary.")])
    list(agent.run("hello"))
    events = list(agent.compact())
    assert any(isinstance(e, Compacted) for e in events)
    assert len(agent.messages) == 1 and len(agent.archived) == 2


def test_compact_with_too_little_history(ws, home):
    agent = make_agent(ws, home, [])
    events = list(agent.compact())
    assert isinstance(events[0], AgentNotice) and "Nothing" in events[0].message


def test_failed_summary_keeps_history(ws, home):
    agent = make_agent(ws, home, [mock_turn("first"), mock_turn("")])
    list(agent.run("hello"))
    before = list(agent.messages)
    events = list(agent.compact())
    assert agent.messages == before and not any(isinstance(e, Compacted) for e in events)


def test_compaction_survives_resume(ws, home):
    agent = make_agent(ws, home, [mock_turn("first"), mock_turn("## Task\nS.")])
    binding = SessionBinding(SessionStore(home), agent)
    list(agent.run("hello"))
    list(agent.compact())
    loaded = SessionStore(home).load(binding.meta.id)
    assert len(loaded.messages) == 1 and len(loaded.archived) == 2


def test_threshold_depends_on_provider():
    assert Settings(provider="anthropic").compact_threshold == 150_000
    assert Settings(provider="local", local_context=65536).compact_threshold == int(65536 * 0.7)
    # Before a model is chosen, a default window is assumed.
    assert Settings(provider="local").compact_threshold == int(32768 * 0.7)
