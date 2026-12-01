// Linux (x64). Paths and the install like macOS; the engine like Windows (llama.cpp with
// GGUF models), so the model list and the downloaded check match what the backend uses.

const os = require("node:os");
const path = require("node:path");
const { AUTO_MODEL, GGUF_PRESETS } = require("./shared.cjs");

const home = os.homedir();

module.exports = {
  name: "linux",
  weightsFormat: "gguf",

  cliCandidates: () => [path.join(home, ".local", "bin", "dragonfish")],
  cliFileFilters: [],

  // Apps started from a desktop launcher may not have ~/.local/bin on PATH.
  extraPath: () => [path.join(home, ".local", "bin"), "/usr/local/bin"],

  windowOptions: () => ({}), // the desktop's own title bar
  updateWindowChrome: () => {},

  // Electron shows the application menu as a bar in the window.
  menuStyle: "menubar",

  autoUpdate: false,

  modelPresets: [AUTO_MODEL, ...GGUF_PRESETS],
  modelHelp: "Runs on this computer with llama.cpp. A model is downloaded the first time you use it.",

  installSteps: [
    { label: "Install uv (the Python tool manager)", command: "curl -LsSf https://astral.sh/uv/install.sh | sh" },
    {
      label: "Download DragonFish",
      command: "git clone https://github.com/KazukiNoSuzaku/Project-DragonFish.git && cd Project-DragonFish",
    },
    {
      label: "Install the DragonFish engine (llama.cpp is built here, so it needs a C/C++ compiler)",
      command: 'uv tool install --editable ".[local]"',
    },
  ],
  updateSteps: [
    {
      label: "In your Project-DragonFish folder, get the latest code and reinstall",
      command: 'git pull && uv tool install --editable ".[local]" --force',
    },
  ],
  cudaCommand: null, // a CUDA build of llama.cpp on Linux is compiled locally; see the README

  stopProcessTree(proc) {
    if (proc.exitCode === null) proc.kill("SIGTERM");
  },
};
