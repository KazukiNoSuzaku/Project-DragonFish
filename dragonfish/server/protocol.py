"""JSON protocol between the DragonFish backend and its clients (the desktop app).

Every message is a JSON object with a "type" field.

Client -> server:
  hello · send_message{text} · cancel · permission_answer{id, answer} · new_session ·
  resume_session{id} · list_sessions · delete_session{id} · list_files · read_file{path} ·
  get_memory · set_memory{scope, content} · set_mode{mode} · compact

Server -> client:
  state · event{event} · permission_request{id, name, input, reason, preview} · sessions ·
  file_tree · file_content · memory · error{message}

`state` carries `version` (the DragonFish version) and `protocol` (PROTOCOL_VERSION), so the
app can tell an engine too old for it and ask for an update.
"""

from __future__ import annotations

import dataclasses
import re
from typing import Any

from dragonfish.core.events import AgentEvent
from dragonfish.core.sessions import to_jsonable

# Bump when the app starts relying on a message or field an older backend does not send.
# 1: the original protocol. 2: `state` gains version, protocol and machine.
PROTOCOL_VERSION = 2

_CAMEL = re.compile(r"(?<!^)(?=[A-Z])")


def event_kind(event: AgentEvent) -> str:
    """TextDelta -> "text_delta", ToolResultEvent -> "tool_result"."""
    name = type(event).__name__.removesuffix("Event")
    return _CAMEL.sub("_", name).lower()


def encode_event(event: AgentEvent) -> dict[str, Any]:
    data = to_jsonable(dataclasses.asdict(event))
    return {"type": "event", "event": {"kind": event_kind(event), **data}}


def transcript(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """History -> display items: user/assistant text, and tool calls paired with results."""
    items: list[dict[str, Any]] = []
    tools: dict[str, dict[str, Any]] = {}
    for msg in to_jsonable(messages):
        content = msg["content"]
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
        for block in blocks:
            kind = block.get("type")
            if kind == "text" and block.get("text", "").strip():
                items.append({"kind": "message", "role": msg["role"], "text": block["text"]})
            elif kind == "tool_use":
                item: dict[str, Any] = {
                    "kind": "tool",
                    "id": block["id"],
                    "name": block["name"],
                    "input": block.get("input", {}),
                    "output": None,
                    "is_error": False,
                }
                tools[block["id"]] = item
                items.append(item)
            elif kind == "tool_result" and block.get("tool_use_id") in tools:
                result = block.get("content", "")
                if isinstance(result, list):
                    result = "\n".join(b.get("text", "") for b in result if isinstance(b, dict))
                tools[block["tool_use_id"]].update(
                    output=result, is_error=bool(block.get("is_error"))
                )
    return items
