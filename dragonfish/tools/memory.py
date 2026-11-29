"""The remember tool: save a lasting fact to project or user memory."""

from __future__ import annotations

from typing import Any

from dragonfish.core.memory import append_fact, project_memory_path, user_memory_path
from dragonfish.tools.base import Permission, Tool, ToolContext, ToolError, ToolResult

MAX_FACT_CHARS = 300


def remember(inp: dict[str, Any], ctx: ToolContext) -> ToolResult:
    fact = " ".join(inp["fact"].split())
    if not fact:
        raise ToolError("The fact is empty.")
    if len(fact) > MAX_FACT_CHARS:
        raise ToolError(f"Keep each fact under {MAX_FACT_CHARS} characters; split or shorten it.")
    scope = inp.get("scope", "project")
    if scope == "user":
        if ctx.data_dir is None:
            raise ToolError("User memory is not available here; use scope 'project'.")
        path = user_memory_path(ctx.data_dir)
    else:
        path = project_memory_path(ctx.workspace)
    append_fact(path, fact)
    return ToolResult(
        f"Saved to {scope} memory ({path.name}). It will be loaded in future sessions.",
        display={"kind": "memory", "scope": scope, "fact": fact, "path": str(path)},
    )


REMEMBER_TOOL = Tool(
    "remember",
    "Save a lasting fact to memory so future sessions know it. Only save stable, useful facts; "
    "never secrets, passwords, or one-off details. One short fact per call.",
    {
        "type": "object",
        "properties": {
            "fact": {"type": "string", "description": "One short, self-contained fact."},
            "scope": {
                "type": "string",
                "enum": ["project", "user"],
                "description": "'project' (the default) for anything about this codebase or "
                "how to work on it: commands, tests, conventions, structure, decisions. 'user' "
                "only for the user's personal preferences that apply to every project, such as "
                "'prefers short answers'.",
            },
        },
        "required": ["fact"],
        "additionalProperties": False,
    },
    Permission.WRITE,
    remember,
    injection_sensitive=True,
)
