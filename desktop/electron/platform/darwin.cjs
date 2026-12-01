// macOS (Apple Silicon).

const os = require("node:os");
const path = require("node:path");
const { AUTO_MODEL } = require("./shared.cjs");

const home = os.homedir();

module.exports = {
  name: "darwin",
  weightsFormat: "mlx", // the engine here is MLX

  cliCandidates: () => [path.join(home, ".local", "bin", "dragonfish")],
  cliFileFilters: [],

  // Apps launched from Finder get a minimal PATH; add the usual tool locations.
  extraPath: () => [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"],

  windowOptions: () => ({ titleBarStyle: "hiddenInset" }),
  updateWindowChrome: () => {},

  // The native menu bar at the top of the screen, with the app-name menu.
  menuStyle: "menubar",

  // Squirrel.Mac only installs updates signed with a Developer ID, which the app lacks.
  autoUpdate: false,

  modelPresets: [
    AUTO_MODEL,
    {
      id: "mlx-community/Qwen3.5-9B-4bit",
      label: "Qwen3.5 9B",
      size: "6 GB",
      note: "Best results. Recommended for 16 GB Macs.",
    },
    {
      id: "mlx-community/Qwen3.5-4B-MLX-4bit",
      label: "Qwen3.5 4B",
      size: "3 GB",
      note: "Lighter and faster. For 8 GB Macs.",
    },
  ],
  modelHelp: "Runs on your Mac with MLX. A model is downloaded the first time you use it.",

  installSteps: [
    { label: "Install uv (the Python tool manager)", command: "curl -LsSf https://astral.sh/uv/install.sh | sh" },
    {
      label: "Download DragonFish",
      command: "git clone https://github.com/KazukiNoSuzaku/Project-DragonFish.git && cd Project-DragonFish",
    },
    { label: "Install the DragonFish engine", command: 'uv tool install --editable ".[local]"' },
  ],
  updateSteps: [
    {
      label: "In your Project-DragonFish folder, get the latest code and reinstall",
      command: 'git pull && uv tool install --editable ".[local]" --force',
    },
  ],
  cudaCommand: null, // MLX always uses the Mac's GPU

  stopProcessTree(proc) {
    if (proc.exitCode === null) proc.kill("SIGTERM");
  },
};
