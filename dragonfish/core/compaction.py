"""Conversation summarization: when the context gets full, continue from a summary."""

from __future__ import annotations

import copy
from typing import Any

SUMMARY_REQUEST = """\
The conversation is getting too long for your context window. Do not call any tools now.
Write a summary that lets you continue the work seamlessly from it alone. Use these headings:

## Task
What the user asked for, including their most recent request, in their words where useful.
## Decisions
Choices made and why (libraries, structure, conventions).
## Files
Each file created or changed, with one line on what it contains.
## Current state
What works, what is failing, and the last command results that matter (exact error messages).
## Next steps
The concrete next actions to finish the task.

Be specific and complete; anything not in the summary will be lost."""

CONTINUE_PREFIX = (
    "[The earlier part of this conversation was summarized to free up context. "
    "Continue the task from this summary. Do not repeat work that is already done.]"
)


def summary_request(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The history plus a request to summarize it (without modifying `messages`)."""
    request = {"type": "text", "text": SUMMARY_REQUEST}
    out = list(messages)
    if out and out[-1]["role"] == "user":
        last = copy.copy(out[-1])
        content = last["content"]
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        last["content"] = [*content, request]
        out[-1] = last
    else:
        out.append({"role": "user", "content": [request]})
    return out


def compacted_history(summary: str) -> list[dict[str, Any]]:
    return [
        {
            "role": "user",
            "content": [{"type": "text", "text": f"{CONTINUE_PREFIX}\n\n{summary.strip()}"}],
        }
    ]
