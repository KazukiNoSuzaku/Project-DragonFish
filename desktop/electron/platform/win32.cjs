// Windows 10/11 (x64).

const { execFile } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { AUTO_MODEL } = require("./shared.cjs");

const home = os.homedir();
const TITLE_BAR_HEIGHT = 36; // the custom title bar in the page (TitleBar.tsx) is this tall

module.exports = {
  name: "win32",

  // Where `uv tool install` puts dragonfish.exe (uv's default tool bin folder on Windows).
  cliCandidates: () => [path.join(home, ".local", "bin", "dragonfish.exe")],
  cliFileFilters: [{ name: "DragonFish", extensions: ["exe"] }],

  // Folders added to PATH for the backend. Apps started from the Start menu get the PATH
  // of the moment Windows signed in, which misses tools installed since.
  extraPath: () => [path.join(home, ".local", "bin")],

  // The page draws the title bar; Windows draws the minimise/maximise/close buttons over it.
  windowOptions: (colors) => ({
    titleBarStyle: "hidden",
    titleBarOverlay: { ...colors, height: TITLE_BAR_HEIGHT },
    autoHideMenuBar: true,
  }),
  updateWindowChrome: (win, colors) => win.setTitleBarOverlay({ ...colors, height: TITLE_BAR_HEIGHT }),

  // No menu bar row: the page's ☰ button pops the application menu up (Menu.popup).
  menuStyle: "popup",

  // electron-updater with the per-user NSIS installer: no admin rights needed.
  autoUpdate: true,

  modelPresets: [
    AUTO_MODEL,
    {
      id: "unsloth/Qwen3.5-9B-GGUF",
      file: "Qwen3.5-9B-Q4_K_M.gguf",
      label: "Qwen3.5 9B",
      size: "5.7 GB",
      note: "Best results. Needs an NVIDIA GPU with 8 GB, or 16 GB of RAM (slow on CPU).",
    },
    {
      id: "unsloth/Qwen3.5-4B-GGUF",
      file: "Qwen3.5-4B-Q4_K_M.gguf",
      label: "Qwen3.5 4B",
      size: "2.7 GB",
      note: "Good balance. For 12 GB of RAM or a 4 GB GPU.",
    },
    {
      id: "unsloth/Qwen3.5-2B-GGUF",
      file: "Qwen3.5-2B-Q4_K_M.gguf",
      label: "Qwen3.5 2B",
      size: "1.3 GB",
      note: "Light. For 8 GB of RAM.",
    },
    {
      id: "unsloth/Qwen3.5-0.8B-GGUF",
      file: "Qwen3.5-0.8B-Q4_K_M.gguf",
      label: "Qwen3.5 0.8B",
      size: "0.5 GB",
      note: "Smallest and fastest; simple tasks only. For 4 GB PCs.",
    },
  ],
  modelHelp: "Runs on this PC with llama.cpp. A model is downloaded the first time you use it.",

  // Shown on the setup screen, in PowerShell. The CLI is installed from a Git checkout.
  installSteps: [
    {
      label: "Install uv (the Python tool manager)",
      command: 'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"',
    },
    {
      label: "Download DragonFish (needs Git for Windows: https://git-scm.com/download/win)",
      command: "git clone https://github.com/KazukiNoSuzaku/Project-DragonFish.git; cd Project-DragonFish",
    },
    { label: "Install the DragonFish engine", command: 'uv tool install --editable ".[local]"' },
  ],
  updateSteps: [
    {
      label: "In your Project-DragonFish folder, get the latest code and reinstall",
      command: 'git pull; uv tool install --editable ".[local]" --force',
    },
  ],
  // NVIDIA GPUs: the CUDA build of llama.cpp plus the CUDA runtime it needs, from NVIDIA's
  // PyPI wheels (no 3 GB CUDA Toolkit). Same as CUDA_INSTALL in dragonfish/platform/gpu_libs.py.
  cudaCommand:
    'uv tool install --editable ".[local]" --force --reinstall-package llama-cpp-python ' +
    "--index llama-cpp-cpu=https://abetlen.github.io/llama-cpp-python/whl/cu124 " +
    '--with "nvidia-cuda-runtime-cu12==12.4.*" --with "nvidia-cublas-cu12==12.4.*"',

  // Ends the backend and everything it started. The backend already puts its shell commands
  // in a Job Object that dies with it; taskkill /T is the backstop for anything else.
  stopProcessTree(proc) {
    if (!proc.pid || proc.exitCode !== null) return;
    execFile("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true }, (err) => {
      if (err && proc.exitCode === null) proc.kill();
    });
  },
};
