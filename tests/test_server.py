"""The desktop backend: security checks and the WebSocket protocol, with a scripted model."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from dragonfish.core.config import Settings
from dragonfish.core.events import TextDelta
from dragonfish.providers.mock import MockProvider, mock_turn
from dragonfish.server.app import Backend, allowed_origin, create_app
from dragonfish.server.protocol import encode_event, event_kind, transcript

TOKEN = "test-token"


@pytest.fixture
def ws_dir(tmp_path: Path) -> Path:
    d = (tmp_path / "proj").resolve()
    d.mkdir()
    (d / "app.py").write_text("print('hi')\n")
    (d / "pkg").mkdir()
    (d / "pkg" / "mod.py").write_text("x = 1\n")
    return d


def make_client(ws_dir: Path, tmp_path: Path, turns, mode="ask") -> tuple[TestClient, Backend]:
    settings = Settings(workspace=ws_dir, data_dir=tmp_path / "home", permission_mode=mode)
    backend = Backend(settings, MockProvider(turns))
    return TestClient(create_app(backend, TOKEN)), backend


def receive_until(ws, predicate, limit=200):
    seen = []
    for _ in range(limit):
        msg = ws.receive_json()
        seen.append(msg)
        if predicate(msg):
            return msg, seen
    raise AssertionError(f"condition never met; saw {[m['type'] for m in seen]}")


def is_event(kind):
    return lambda m: m["type"] == "event" and m["event"]["kind"] == kind


# --- security -----------------------------------------------------------------------------


def test_wrong_token_is_rejected(ws_dir, tmp_path):
    client, _ = make_client(ws_dir, tmp_path, [])
    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws?token=nope") as ws:
        ws.receive_json()


def test_foreign_web_origin_is_rejected(ws_dir, tmp_path):
    client, _ = make_client(ws_dir, tmp_path, [])
    with (
        pytest.raises(WebSocketDisconnect),
        client.websocket_connect(
            f"/ws?token={TOKEN}", headers={"origin": "https://evil.example"}
        ) as ws,
    ):
        ws.receive_json()


@pytest.mark.parametrize(
    ("origin", "ok"),
    [
        (None, True),
        ("null", True),
        ("file://", True),
        ("http://localhost:5173", True),
        ("http://127.0.0.1:5173", True),
        ("https://evil.example", False),
        ("http://localhost.evil.example", False),
    ],
)
def test_allowed_origin(origin, ok):
    assert allowed_origin(origin) is ok


# --- protocol -----------------------------------------------------------------------------


def test_event_encoding():
    assert event_kind(TextDelta("x")) == "text_delta"
    assert encode_event(TextDelta("hi")) == {
        "type": "event",
        "event": {"kind": "text_delta", "text": "hi"},
    }


def test_transcript_pairs_tool_calls_with_results():
    history = [
        {"role": "user", "content": [{"type": "text", "text": "go"}]},
        {
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "", "signature": "s"},
                {"type": "text", "text": "Listing."},
                {"type": "tool_use", "id": "t1", "name": "list_dir", "input": {}},
            ],
        },
        {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "a.py"}],
        },
    ]
    items = transcript(history)
    assert [i["kind"] for i in items] == ["message", "message", "tool"]
    assert items[2]["output"] == "a.py" and items[2]["is_error"] is False


def test_hello_returns_state_and_sessions(ws_dir, tmp_path):
    client, _ = make_client(ws_dir, tmp_path, [])
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "hello"})
        state = ws.receive_json()
        sessions = ws.receive_json()
    assert state["type"] == "state" and state["workspace"] == str(ws_dir)
    assert state["mode"] == "ask" and state["transcript"] == []
    assert sessions["type"] == "sessions" and sessions["sessions"] == []


def test_full_tool_loop_with_permission_round_trip(ws_dir, tmp_path):
    client, _ = make_client(
        ws_dir,
        tmp_path,
        [
            mock_turn("Writing.", [("write_file", {"path": "new.py", "content": "y = 2\n"})]),
            mock_turn("All done."),
        ],
    )
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "send_message", "text": "make new.py"})
        ask, _ = receive_until(ws, lambda m: m["type"] == "permission_request")
        assert ask["name"] == "write_file" and "+y = 2" in ask["preview"]
        ws.send_json({"type": "permission_answer", "id": ask["id"], "answer": "yes"})
        result, _ = receive_until(ws, is_event("tool_result"))
        assert result["event"]["is_error"] is False
        done, seen = receive_until(ws, is_event("turn_finished"))
        assert done["event"]["stop_reason"] == "end_turn"
        text = "".join(m["event"]["text"] for m in seen if is_event("text_delta")(m))
        assert text == "All done."
        sessions, _ = receive_until(ws, lambda m: m["type"] == "sessions")
    assert (ws_dir / "new.py").read_text() == "y = 2\n"
    assert sessions["sessions"][0]["title"] == "make new.py"


def test_denied_permission(ws_dir, tmp_path):
    client, _ = make_client(
        ws_dir,
        tmp_path,
        [mock_turn(None, [("bash", {"command": "echo hi"})]), mock_turn("OK, I won't.")],
    )
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "send_message", "text": "run it"})
        ask, _ = receive_until(ws, lambda m: m["type"] == "permission_request")
        ws.send_json({"type": "permission_answer", "id": ask["id"], "answer": "no"})
        result, _ = receive_until(ws, is_event("tool_result"))
        assert result["event"]["is_error"] is True
        receive_until(ws, is_event("turn_finished"))


def test_sessions_new_and_resume(ws_dir, tmp_path):
    client, backend = make_client(ws_dir, tmp_path, [mock_turn("first reply")])
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "send_message", "text": "first"})
        receive_until(ws, is_event("turn_finished"))
        first_id = backend.binding.meta.id
        ws.send_json({"type": "new_session"})
        state, _ = receive_until(ws, lambda m: m["type"] == "state")
        assert state["transcript"] == [] and state["session"]["id"] != first_id
        ws.send_json({"type": "resume_session", "id": first_id})
        state, _ = receive_until(ws, lambda m: m["type"] == "state")
        assert [i["text"] for i in state["transcript"]] == ["first", "first reply"]


def test_files_and_memory(ws_dir, tmp_path):
    client, _ = make_client(ws_dir, tmp_path, [])
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "list_files"})
        tree = ws.receive_json()
        assert {e["path"] for e in tree["entries"]} >= {"app.py", "pkg", "pkg/mod.py"}

        ws.send_json({"type": "read_file", "path": "pkg/mod.py"})
        assert ws.receive_json()["content"] == "x = 1\n"

        ws.send_json({"type": "read_file", "path": "../secret"})
        assert "outside the workspace" in ws.receive_json()["message"]

        ws.send_json({"type": "set_memory", "scope": "project", "content": "Use uv."})
        memory = ws.receive_json()
        assert memory["project"]["content"] == "Use uv."
    assert (ws_dir / "DRAGONFISH.md").read_text() == "Use uv."


def test_set_mode(ws_dir, tmp_path):
    client, backend = make_client(ws_dir, tmp_path, [])
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "set_mode", "mode": "auto-edit"})
        assert ws.receive_json()["mode"] == "auto-edit"
        ws.send_json({"type": "set_mode", "mode": "nonsense"})
        assert ws.receive_json()["mode"] == "auto-edit"
    assert backend.gate.mode == "auto-edit"


def test_backend_resumes_a_session_on_restart(ws_dir, tmp_path):
    """The app restarts the backend after a settings change and passes the session id."""
    client, backend = make_client(ws_dir, tmp_path, [mock_turn("kept reply")])
    with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        ws.send_json({"type": "send_message", "text": "keep me"})
        receive_until(ws, is_event("turn_finished"))
    session_id = backend.binding.meta.id

    settings = Settings(workspace=ws_dir, data_dir=tmp_path / "home")
    restarted = Backend(settings, MockProvider([]), resume=session_id)
    assert restarted.binding.meta.id == session_id
    assert [i["text"] for i in restarted.state()["transcript"]] == ["keep me", "kept reply"]

    # An unknown id (e.g. a conversation that was never saved) starts fresh instead of failing.
    fresh = Backend(settings, MockProvider([]), resume="does-not-exist")
    assert fresh.state()["transcript"] == []
