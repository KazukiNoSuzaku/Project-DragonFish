# DragonFish

A small, hand-built AI coding agent for your terminal. You describe a task and DragonFish
plans it, writes the files, runs the code and tests, reads the errors, and fixes them.

DragonFish runs an open model (**Qwen**) **entirely on your own Mac**: no API key, no account,
no internet connection once the model is downloaded, and no cost per request.

> Status: early, work in progress. See [docs/PLAN.md](docs/PLAN.md) for the roadmap.

---

## Requirements

| | Needed |
|---|---|
| Computer | A Mac with Apple Silicon (M1 or newer) |
| Operating system | macOS 14 (Sonoma) or newer |
| Memory | 16 GB recommended for the default model; 8 GB works with the smaller model (see below) |
| Disk space | About 7 GB free (6 GB for the default model) |
| Tools | [`uv`](https://docs.astral.sh/uv/) (installs Python for you) and `git` |

The local model runs on [MLX](https://github.com/ml-explore/mlx), Apple's machine-learning
framework, so it does not work on Intel Macs, Windows or Linux yet.

---

## Setup

### 1. Install `uv`

`uv` manages Python and DragonFish's dependencies. You don't need to install Python yourself:
`uv` downloads Python 3.12 automatically.

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Or, with Homebrew: `brew install uv`. Open a new terminal window afterwards.

### 2. Get the code

```bash
git clone https://github.com/KazukiNoSuzaku/Project-DragonFish.git
cd Project-DragonFish
```

### 3. Install the `dragonfish` command

```bash
uv tool install --editable ".[local]"
```

This installs DragonFish with its local-model support, and puts a `dragonfish` command in
`~/.local/bin` so you can run it from any folder. `--editable` means changes you make to
the code take effect immediately, without reinstalling.

If your terminal then says `dragonfish: command not found`, run `uv tool update-shell` and
open a new terminal window.

### 4. Download the model (first run only)

Start DragonFish once:

```bash
dragonfish --local
```

On the first run it asks to download **Qwen3.5-9B** (about 6 GB) from Hugging Face. Answer
`Y`. The download is saved to `~/.dragonfish/models/` and happens only once. If it gets
interrupted, run the same command again and it resumes.

When the download finishes, the model loads (a few seconds) and the DragonFish prompt `❯` appears.

---

## Using DragonFish

DragonFish works on **the folder you start it in**. Make or open a project folder and start
it there:

```bash
mkdir ~/my-calculator && cd ~/my-calculator
dragonfish --local
```

Then type a task, for example:

```
❯ Build a Python calculator with a Tkinter GUI and pytest tests, then run the tests.
```

By default DragonFish **asks before it changes a file or runs a command**, and shows you the
exact change first. Answer `y` (yes), `n` (no) or `a` (always allow this tool for the session).

### Command-line options

| Option | What it does |
|---|---|
| `--local` | Run the local Qwen model (needed for now) |
| `--effort medium` | Faster replies: turns off the model's step-by-step thinking |
| `--local-model <id>` | Use a different MLX model from Hugging Face (see below) |
| `--resume [id]` | Continue the last conversation in this folder (or a specific one) |
| `--mode ask` / `auto-edit` / `yolo` | How much to ask before acting (see below) |
| `--workspace <folder>` | Work on a different folder without `cd`-ing into it |
| `-p "<task>"` | Run one task without the interactive prompt, then exit |
| `--demo` | Try the interface with a scripted fake model (no download needed) |
| `--version`, `--help` | Version and full option list |

### Inside DragonFish

| Type | To |
|---|---|
| `/help` | list commands |
| `/clear` | start a fresh conversation (the current one stays saved) |
| `/sessions`, `/resume <n>` | list and resume saved conversations |
| `/memory`, `/memory edit` | show or edit memory |
| `/init` | have the agent write a `DRAGONFISH.md` for this project |
| `/compact` | summarize the conversation to free up context |
| `/mode auto-edit` | change the permission mode |
| `/tools` | list the tools the agent can use |
| `/cost` | show token usage for the session |
| `/exit` or Ctrl+D | quit |
| Ctrl+C | stop the current task (press again at an empty prompt to quit) |
| Esc, then Enter | new line in your message |

### Memory

DragonFish remembers things between sessions in four ways:

| Feature | How it works | Commands |
|---|---|---|
| **Saved conversations** | Every conversation is saved automatically to `~/.dragonfish/sessions/`. | `dragonfish --local --resume` continues the last conversation in this folder; `/sessions` lists them; `/resume <number>` switches |
| **Project memory** | A `DRAGONFISH.md` file in your project folder, read at the start of every session. Write project notes there: how to run and test it, conventions, structure. (An existing `AGENTS.md` is read too.) | `/init` has the agent explore the project and write it; `/memory` shows it; `/memory edit` opens it |
| **Personal memory** | `~/.dragonfish/MEMORY.md`, for your preferences across all projects. | `/memory edit user` |
| **Learned facts** | The agent saves useful facts itself with its `remember` tool (it asks first). They are added under a `## Learned` heading in the memory file. | — |
| **Summaries** | When a long task fills the model's context, DragonFish summarizes the conversation so far and continues from the summary. | `/compact` summarizes now |

Memory files are loaded at the start of a session. If you edit them, start a new conversation
with `/clear` to pick up the changes. Memory is kept short (about 2,000 tokens) so it fits the
local model's context, so keep the files focused.

For safety, once the agent has read content from the web, it always asks before saving to
memory, even in `yolo` mode, so a web page can't plant instructions in your future sessions.

### Permission modes

| Mode | Reading files | Changing files | Running commands |
|---|---|---|---|
| `ask` (default) | allowed | asks you | asks you |
| `auto-edit` | allowed | allowed | asks you |
| `yolo` | allowed | allowed | allowed |

Use `yolo` only in a throwaway folder.

### Safety

- The agent can only read and write files **inside the folder it was started in**.
- Dangerous commands are refused in every mode, including `yolo`: for example `sudo`,
  deleting your home folder, formatting disks, or piping a download into a shell.
- Commands run in a fresh shell in your project folder, with a time limit.

---

## Desktop app

DragonFish also has a desktop app: a chat window with tool cards, diffs, approval buttons,
your saved conversations, a file browser with a code viewer, a memory editor and a settings
page. It runs the same agent as the terminal version.

The app runs the `dragonfish` command in the background, so **do the Setup steps above
first** (install `dragonfish` and download the model).

### Option A: build the installer (`.dmg`)

Needs [Node.js](https://nodejs.org) 22.12 or newer (`node --version` to check).

```bash
cd desktop
npm install
npm run dist
```

This creates `desktop/release/DragonFish-0.1.0-arm64.dmg` (about 120 MB; Apple Silicon only).
Open it and drag **DragonFish** into **Applications**.

The app is not signed with an Apple Developer ID, so the first time you open it macOS blocks
it. Either:

- right-click DragonFish in Applications, choose **Open**, then **Open** again (on macOS 15+
  you may need **System Settings → Privacy & Security → Open Anyway**), or
- run `xattr -dr com.apple.quarantine /Applications/DragonFish.app` once.

This is only needed for a `.dmg` that was downloaded or copied from another Mac. One you build
yourself opens normally.

### Option B: run it from the source folder

```bash
cd desktop
npm install          # first time only
npm run build        # first time, and after you change the app's code
npm start
```

For app development, `npm run dev` starts it with live reload.

### Using the app

- When the window opens, choose a project folder. The app starts DragonFish in the background
  (it loads the model, which takes a few seconds) and connects to it.
- **File → Open Folder…** (⌘O) switches to another project.
- **Settings** (⌘, or the ⚙ button, or click the model name in the status bar):
  - **Model**: Qwen3.5 9B (default), Qwen3.5 4B, or any other MLX model from Hugging Face.
    A model you haven't used before is downloaded when you save (the loading screen shows
    the progress).
  - **Reasoning**: thinking on (best results) or off (faster).
  - **Default permission mode**: ask, auto-edit or yolo.

  Saving restarts the agent with the new settings, and your conversation stays open.
- Approval cards accept keyboard shortcuts: **Y** allow, **A** always allow, **N** deny.
- In the message box, `/compact` summarizes the conversation, `/new` starts a new chat and
  `/init` writes a `DRAGONFISH.md` for the project.

---

## Choosing a model

| Model | Download | Best for |
|---|---|---|
| `mlx-community/Qwen3.5-9B-4bit` (default) | 6 GB | 16 GB Macs; best results |
| `mlx-community/Qwen3.5-4B-MLX-4bit` | 3 GB | 8 GB Macs, or when you want it lighter and faster |

```bash
dragonfish --local --local-model mlx-community/Qwen3.5-4B-MLX-4bit
```

Any model is downloaded on first use, the same way as the default.

---

## Performance and memory

- **While DragonFish is open** in local mode, the model uses about 6–8 GB of memory (about
  3–4 GB with the 4B model). While it is generating, your Mac's GPU is busy and other apps
  may feel slower, especially on a 16 GB Mac with many apps open.
- **When you quit DragonFish**, all of that memory is freed immediately. Nothing keeps
  running in the background: there is no server or background service.
- To make it lighter: use `--effort medium`, use the 4B model, or close memory-heavy apps.
- Expect a small local model to be slower and make more mistakes than large cloud models.
  It reads its own errors and retries, so give it a few steps.

---

## How it works

DragonFish does not use Ollama or any model server. The model runs **inside the DragonFish
process** using MLX:

1. The conversation is converted to Qwen's chat format, including the list of tools.
2. Qwen generates a reply token by token, streamed to your screen.
3. DragonFish parses Qwen's tool calls (written as XML, such as `<function=bash>…`) and runs them.
4. The results go back to the model, and the loop repeats until the task is done.

Within a task, DragonFish reuses the model's cache of the conversation, so each step only
processes the new text. When the conversation gets long, older tool output is trimmed to make room.

The code is organised as:

```
dragonfish/
  core/       the agent loop, permissions, settings, events
  providers/  model back ends: local_mlx.py (Qwen via MLX), qwen_format.py (prompt + parsing)
  tools/      file tools (fs.py) and the shell tool (shell.py)
  cli/        the terminal interface: banner, rendering, prompt, slash commands
  server/     `dragonfish serve`: the WebSocket backend for the desktop app
desktop/      the desktop app (Electron + React + TypeScript)
```

---

## Where DragonFish keeps its files

| Path | Contents |
|---|---|
| `~/.dragonfish/models/` | downloaded models |
| `~/.dragonfish/sessions/` | saved conversations |
| `~/.dragonfish/MEMORY.md` | your personal memory |
| `<project>/DRAGONFISH.md` | that project's memory |
| `~/.dragonfish/history` | your prompt history |
| `~/.dragonfish/config.toml` | optional default settings (for example `effort = "medium"`) |

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `dragonfish: command not found` | Run `uv tool update-shell`, then open a new terminal. |
| `Local models need the MLX extra` | Reinstall with the extra: `uv tool install --editable ".[local]" --force` |
| The download stopped partway | Run `dragonfish --local` again; it resumes. |
| `The conversation is too long for the local model` | Type `/clear` to start a fresh conversation. |
| It is slow, or the Mac feels sluggish | Use `--effort medium` or the 4B model, and close other heavy apps. |
| The app says it could not start the `dragonfish` command | Install it (Setup step 3), then click **Try again**. |
| The app shows an error after you changed the model | Open **Settings…** from the error screen and pick a model that works. |
| macOS says the app "can't be opened" or "is damaged" | See "Option A" under Desktop app: right-click → Open, or remove the quarantine flag. |
| The pixel banner looks garbled | Use a terminal with true-color support: iTerm2, Ghostty, or the VS Code terminal. |

---

## Uninstall

```bash
uv tool uninstall dragonfish
rm -rf ~/.dragonfish          # removes downloaded models, history and settings
rm -rf /Applications/DragonFish.app "$HOME/Library/Application Support/DragonFish"  # the desktop app
```

---

## For developers

```bash
uv sync --extra local               # set up a development environment
uv run pytest                       # run the test suite
uv run ruff check . && uv run mypy dragonfish
uv run python scripts/local_smoke.py   # live end-to-end test with the local model
```
