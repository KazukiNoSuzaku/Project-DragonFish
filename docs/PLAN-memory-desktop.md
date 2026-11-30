# DragonFish v2 — Memory and Desktop App

Two additions to DragonFish, both built on the existing agent core:

1. **Memory**: saved sessions, project and user memory files, agent-written memory, and
   conversation summarization.
2. **A desktop app** built with **Electron** (the framework behind VS Code, Cursor and the
   Claude desktop app; it uses the Node.js already installed): a native Mac app window with a chat, tool cards, approvals, sessions and a
   file/diff viewer. It is separate from the CLI and shares the same agent core.

---

## Part 1 — Memory

### 1.1 Saved sessions and resume

- `core/sessions.py` — `SessionStore` saves each conversation to
  `~/.dragonfish/sessions/<id>.json` after every step (written atomically): metadata
  (id, title, workspace, model, created, updated), the working history, and any history
  archived by summarization.
- The title is the first user message, shortened.
- CLI: `dragonfish --resume` (most recent session for this folder), `dragonfish --resume <id>`,
  `/resume` (pick from a list), `/sessions`.
- Desktop: the left sidebar lists sessions for the current workspace.
- Messages are stored in the canonical format. Claude SDK objects are serialized with
  `model_dump()`; local-model messages are already plain dicts.
- Caveat: a Claude session resumes on the same model, since Claude's thinking blocks are tied
  to the model that wrote them.

### 1.2 Project and user memory files

| File | Scope | Written by |
|---|---|---|
| `<workspace>/DRAGONFISH.md` | one project: conventions, commands, structure | the user, `/init`, or the agent |
| `~/.dragonfish/MEMORY.md` | the user, across projects: preferences | the user or the agent |

- `core/memory.py` loads both and adds them to the system prompt in a `# Memory` section.
- If a project has an `AGENTS.md` but no `DRAGONFISH.md`, it is read (read-only) for compatibility.
- **Loaded once, at the start of a session.** Changes during a session are not re-injected
  into the system prompt, because that would invalidate the prompt/KV cache.
- **Size cap** of about 8,000 characters (about 2,000 tokens) in total, because the local
  model's context is small. Beyond the cap, the oldest learned entries are dropped from the
  prompt and `/memory` warns.
- `/init`: the agent explores the project and writes a first `DRAGONFISH.md` (with approval).

### 1.3 Agent-written memory

- New tool `remember(fact, scope: "project" | "user")`. It appends `- <fact> (YYYY-MM-DD)` under a
  `## Learned` heading in the right file.
- Permission: WRITE (asks in `ask` mode).
- **Prompt-injection guard:** once web content is in the conversation, `remember` always
  asks, even in `yolo`. Otherwise a malicious page could plant an instruction that returns in
  every future session.
- The system prompt tells the agent when to remember: stable facts about the project or the
  user's preferences, never secrets or one-off details.
- `/memory` shows both files. `/memory edit` opens them in `$EDITOR`.

### 1.4 Conversation summarization

- `core/compaction.py`. When context use passes a threshold (local: 70% of `local_context`;
  Claude: 150k tokens), the agent pauses between steps and asks the model, with no tools, for a
  structured summary:
  - the task and the user's requests
  - decisions made
  - files changed
  - current state
  - errors seen
  - next steps
- The working history is replaced by one user message containing the summary and an
  instruction to continue. The full transcript stays in the session file and the UI.
- The existing trimming of old tool output stays as the first line of defence; summarization
  is the second.
- A `Compacted` event tells the UI, which shows a divider: "Earlier conversation summarized".
- `/compact` triggers it manually.

---

## Part 2 — Desktop app

### 2.1 Architecture

```
┌──────────── DragonFish.app (Electron) ─────────────────┐
│  main process: starts the backend, native menus,       │
│  folder picker                                         │
│  window (renderer): React + TypeScript UI              │
└───────────────┬────────────────────────────────────────┘
                │ WebSocket on 127.0.0.1 (random port + secret token)
┌───────────────▼────────────────────────────────────────┐
│  dragonfish serve   (Python, FastAPI)                  │
│  Agent · memory · sessions · tools · Qwen (MLX)/Claude │
└────────────────────────────────────────────────────────┘
```

- **`dragonfish serve`** is a new backend command. It runs the same `Agent` the CLI uses and
  streams its events as JSON.
- The model (Qwen) is loaded once per backend process, and one task runs at a time.
- **Security:**
  - the backend listens on `127.0.0.1` only;
  - every connection must present a random token that the app passes to the backend at launch;
  - the `Origin` header is checked.

  Without these, any web page open in a browser could connect to localhost and drive the agent.
- **Protocol (JSON over WebSocket):**

  | Direction | Messages |
  |---|---|
  | app → backend | `send_message`, `cancel`, `permission_answer`, `new_session`, `resume_session`, `list_sessions`, `list_files`, `read_file`, `get_memory`, `set_memory`, `set_mode`, `set_workspace` |
  | backend → app | every agent event (`text_delta`, `tool_call_ready`, `tool_result`, `turn_usage`, `notice`, `turn_finished`, `compacted`), plus `permission_request`, `session_list`, `file_tree`, `file_content`, `ready` |

  The same protocol could later power a VS Code extension.

### 2.2 The window

```
┌──────────────┬───────────────────────────────────┬──────────────────┐
│ Sessions     │  Chat                             │  Workspace       │
│ + New        │  you: build a calculator          │  📁 calculator/   │
│ ● calculator │  ◆ write_file calc.py   [diff ▾]  │     engine.py    │
│   todo-api   │  ◆ bash pytest -q  ✓ 12 passed    │  📄 gui.py        │
│              │  ┌ Allow edit_file? ─────────┐    │──────────────────│
│ Memory       │  │ - x = 1   + x = 2         │    │  File / diff     │
│ Settings     │  │ [Allow] [Always] [Deny]   │    │  viewer (Monaco) │
│              │  └───────────────────────────┘    │                  │
│              │  [ message…              ] [Send] │                  │
└──────────────┴───────────────────────────────────┴──────────────────┘
  Qwen3.5-9B (local) · ask mode · 12k / 64k context · 0:42
```

- **Chat:** streamed Markdown, collapsible tool cards, inline diffs, and approval cards with
  Allow / Always / Deny.
- **Workspace panel:** a file tree of the open folder, a file viewer, and diffs of the agent's
  changes. It uses Monaco, the editor component from VS Code (MIT licence), in read-only mode.
- **Sessions sidebar:** new session, resume a session, and rename or delete.
- **Memory page:** view and edit `DRAGONFISH.md` and `MEMORY.md`.
- **Settings:** model (local or Claude), effort, permission mode, and the workspace folder
  (a native folder picker).
- **Design:** DragonFish's own teal and ember palette and pixel logo, not a copy of any other
  product's look.

### 2.3 Repo layout

```
dragonfish/server/   app.py (FastAPI), protocol.py (message types), runner.py (agent per session)
desktop/             the Electron app: main process + preload + React renderer (Vite)
  src/main/          starts `dragonfish serve`, reads its port and token, opens the window
  src/renderer/      React + TypeScript UI
```

### 2.4 Packaging

- Development: `cd desktop && npm install && npm run dev`. This uses the installed
  `dragonfish` command as the backend.
- Release (later milestone): an unsigned `.dmg` for local use. Bundling Python inside the app
  (so users don't need `uv`) is a separate, later step.

---

## Milestones

| # | Milestone | Done when |
|---|---|---|
| M1 | Saved sessions + `--resume` / `/resume` | A CLI session can be closed and resumed |
| M2 | Project/user memory + `remember` tool + `/memory`, `/init` | The agent remembers a fact across sessions |
| M3 | Summarization + `/compact` | A long local-model task continues past the context limit |
| M4 | `dragonfish serve` + protocol + tests | A test client completes a tool loop over WebSocket |
| M5 | Desktop shell + chat UI with approvals and sessions | A task runs end to end in the app |
| M6 | Workspace panel (file tree, Monaco viewer, diffs), memory page, settings | — |
| M7 | Packaged `.dmg` | The app launches from Finder |

Memory comes first (M1–M3) because the desktop app's sidebar and memory page are built on it.

## Status (2026-11-30)

| # | Status |
|---|---|
| M1 Sessions + resume | Done |
| M2 Memory files, `remember`, `/memory`, `/init` | Done |
| M3 Summarization + `/compact` | Done |
| M4 `dragonfish serve` + protocol | Done |
| M5 Electron shell + chat, approvals, sessions | Done |
| M6 Files panel (Monaco viewer), memory editor, mode switch, settings page (model, reasoning, default mode) | Done |
| M7 Packaged `.dmg` (arm64, ad-hoc signed, app icon) | Done: launches from the mounted `.dmg` with a Finder-style PATH |
