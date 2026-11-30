// DragonFish desktop: Electron main process.
//
// Starts the Python backend (`dragonfish serve`) with a random secret token, waits for its
// "ready" line, and opens the window. The renderer gets the port and token through the
// preload bridge, never through the page itself.

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const SMOKE = process.env.DRAGONFISH_SMOKE; // folder for screenshots in an automated check
const STATE_FILE = () => path.join(app.getPath("userData"), "state.json");
// Automated checks use their own app data, so they never change the user's settings.
if (SMOKE) app.setPath("userData", path.join(SMOKE, "userdata"));

let win = null;
let backend = null; // { proc, info: Promise<{port, token, workspace}> }
let lastBackendError = null; // shown to the user if the backend crashed
let currentWorkspace = null; // the folder the running backend works in

// ------------------------------------------------------------------- settings

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE(), "utf8"));
  } catch {
    return {};
  }
}

function writeState(patch) {
  const next = { ...readState(), ...patch };
  fs.mkdirSync(path.dirname(STATE_FILE()), { recursive: true });
  fs.writeFileSync(STATE_FILE(), JSON.stringify(next, null, 2));
}

// Model presets shown in Settings. Any other MLX model from Hugging Face can be typed in.
const MODEL_PRESETS = [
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
];
const DEFAULT_SETTINGS = { model: MODEL_PRESETS[0].id, effort: "high", mode: "ask" };
const EFFORTS = ["low", "medium", "high"];
// Themes: "system" follows macOS (Sumi Ink when light, Pearl Glow when dark); Sumi Ink is
// the only light theme. The page applies the colours; here we set the window background and
// the native light/dark look (scrollbars, menus) to match.
const THEME_BACKGROUND = {
  sumi: "#ebe4d8",
  pearl: "#070707",
  crimson: "#0b0a0c",
  silver: "#0a0b0d",
  storm: "#0e0c0c",
  abyss: "#060d1a",
};
const APPEARANCES = ["system", ...Object.keys(THEME_BACKGROUND)];
const OLD_APPEARANCES = { light: "sumi", dark: "pearl" }; // before the theme list

function currentAppearance() {
  const saved = readState().appearance;
  const value = OLD_APPEARANCES[saved] || saved;
  return APPEARANCES.includes(value) ? value : "system";
}

function themeSource(appearance) {
  if (appearance === "system") return "system";
  return appearance === "sumi" ? "light" : "dark";
}

function applyAppearance(appearance) {
  nativeTheme.themeSource = themeSource(appearance);
  win?.setBackgroundColor(windowBackground());
}

function windowBackground() {
  const appearance = currentAppearance();
  if (appearance !== "system") return THEME_BACKGROUND[appearance];
  return nativeTheme.shouldUseDarkColors ? THEME_BACKGROUND.pearl : THEME_BACKGROUND.sumi;
}
const MODES = ["ask", "auto-edit", "yolo"];
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function dataDir() {
  return process.env.DRAGONFISH_HOME || path.join(os.homedir(), ".dragonfish");
}

function isDownloaded(modelId) {
  const dir = path.join(dataDir(), "models", modelId.split("/").pop());
  try {
    return (
      fs.existsSync(path.join(dir, "config.json")) &&
      fs.readdirSync(dir).some((f) => f.endsWith(".safetensors"))
    );
  } catch {
    return false;
  }
}

function currentSettings() {
  const saved = readState().settings || {};
  return {
    model: MODEL_ID.test(saved.model || "") ? saved.model : DEFAULT_SETTINGS.model,
    effort: EFFORTS.includes(saved.effort) ? saved.effort : DEFAULT_SETTINGS.effort,
    mode: MODES.includes(saved.mode) ? saved.mode : DEFAULT_SETTINGS.mode,
  };
}

function validateSettings(next) {
  if (!next || typeof next !== "object") return "Invalid settings.";
  if (!MODEL_ID.test(next.model || "")) {
    return "The model must be a Hugging Face id like mlx-community/Qwen3.5-9B-4bit.";
  }
  if (!EFFORTS.includes(next.effort)) return "Unknown effort level.";
  if (!MODES.includes(next.mode)) return "Unknown permission mode.";
  return null;
}

function settingsArgs() {
  // DRAGONFISH_ARGS overrides everything (for development).
  if (process.env.DRAGONFISH_ARGS) return process.env.DRAGONFISH_ARGS.split(" ").filter(Boolean);
  const s = currentSettings();
  return ["--local", "--local-model", s.model, "--effort", s.effort, "--mode", s.mode];
}

// -------------------------------------------------------------------- backend

function findDragonfish() {
  if (process.env.DRAGONFISH_BIN) return process.env.DRAGONFISH_BIN;
  const local = path.join(os.homedir(), ".local", "bin", "dragonfish");
  return fs.existsSync(local) ? local : "dragonfish";
}

function startBackend(workspace, resume) {
  stopBackend();
  lastBackendError = null;
  currentWorkspace = workspace;
  const token = crypto.randomBytes(32).toString("base64url");
  const args = ["serve", ...settingsArgs(), "--workspace", workspace];
  if (resume) args.push("--resume", resume);
  // Apps launched from Finder get a minimal PATH; add the usual tool locations.
  const PATH = [
    path.join(os.homedir(), ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    process.env.PATH || "",
  ].join(":");

  const proc = spawn(findDragonfish(), args, {
    env: { ...process.env, PATH, DRAGONFISH_SERVER_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });

  const info = new Promise((resolve, reject) => {
    let buffer = "";
    proc.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        try {
          const msg = JSON.parse(line);
          if (msg.ready) resolve({ port: msg.port, token, workspace });
          if (msg.status) win?.webContents.send("backend:status", String(msg.status));
        } catch {
          /* not the ready line */
        }
      }
    });
    proc.on("error", (err) =>
      reject(
        new Error(
          `Could not start the "dragonfish" command (${err.message}).\n\n` +
            "The app runs the DragonFish command-line tool, so install that first. In the " +
            'Project-DragonFish folder, run:\n\n  uv tool install --editable ".[local]"\n\n' +
            "then click Try again.",
        ),
      ),
    );
    proc.on("exit", (code) => {
      const message = `The DragonFish backend stopped (exit code ${code}).\n${stderr.trim()}`;
      reject(new Error(message));
      if (backend && backend.proc === proc) {
        backend = null;
        lastBackendError = message;
        win?.webContents.send("backend:exit", message);
      }
    });
  });
  info.catch(() => {}); // errors are reported to the renderer when it asks for the info
  backend = { proc, info };
  return info;
}

function stopBackend() {
  if (backend) {
    const { proc } = backend;
    backend = null;
    proc.kill("SIGTERM");
  }
}

async function chooseWorkspace() {
  const result = await dialog.showOpenDialog(win, {
    title: "Open a project folder",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const workspace = result.filePaths[0];
  writeState({ workspace });
  return startBackend(workspace);
}

// --------------------------------------------------------------------- window

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    title: "DragonFish",
    backgroundColor: windowBackground(),
    titleBarStyle: "hiddenInset",
    show: !SMOKE,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(DEV_URL || "file://")) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });
  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  if (SMOKE) runSmoke();
}

function buildMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "CmdOrCtrl+,",
          click: () => win?.webContents.send("settings:open"),
        },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "Open Folder…",
          accelerator: "CmdOrCtrl+O",
          click: async () => {
            if (await chooseWorkspace()) win?.webContents.send("backend:restarted");
          },
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Automated check: capture screenshots of the running app, then quit.
async function runSmoke() {
  const shot = async (name) => {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SMOKE, name), image.toPNG());
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 120; i++) {
    if (await win.webContents.executeJavaScript("window.__dragonfishReady === true")) break;
    await wait(500);
  }
  await wait(1000);
  await shot("1-ready.png");
  const prompt = process.env.DRAGONFISH_SMOKE_PROMPT || "hello";
  await win.webContents.executeJavaScript(`window.__dragonfishSend?.(${JSON.stringify(prompt)})`);
  await wait(Number(process.env.DRAGONFISH_SMOKE_WAIT || 9000));
  await shot("2-after-message.png");
  if (process.env.DRAGONFISH_SMOKE_SETTINGS) {
    // Open Settings, turn thinking off, save, and check the conversation survives the restart.
    const js = (code) => win.webContents.executeJavaScript(code);
    win.webContents.send("settings:open");
    await wait(1500);
    await shot("3-settings.png");
    await js(`[...document.querySelectorAll(".segmented button")].find(b => b.textContent === "Thinking off")?.click()`);
    await wait(300);
    await js(`[...document.querySelectorAll(".modal-foot button")].find(b => b.textContent.includes("Save"))?.click()`);
    await wait(1500);
    await shot("4-restarting.png");
    for (let i = 0; i < 120; i++) {
      if (await js("window.__dragonfishReady === true")) break;
      await wait(500);
    }
    await wait(1500);
    await shot("5-after-restart.png");
    fs.writeFileSync(path.join(SMOKE, "state.json"), fs.readFileSync(STATE_FILE()));
  }
  app.quit();
}

// ------------------------------------------------------------------------ app

ipcMain.handle("backend:info", async () => {
  if (!backend) return { error: lastBackendError || "The backend is not running." };
  try {
    return await backend.info;
  } catch (err) {
    return { error: err.message };
  }
});
ipcMain.handle("workspace:choose", async () => {
  const info = await chooseWorkspace();
  return info ? { ok: true } : { ok: false };
});
ipcMain.handle("settings:get", () => ({
  settings: currentSettings(),
  appearance: currentAppearance(),
  defaults: DEFAULT_SETTINGS,
  presets: MODEL_PRESETS.map((p) => ({ ...p, downloaded: isDownloaded(p.id) })),
  modelsDir: path.join(dataDir(), "models"),
  overridden: Boolean(process.env.DRAGONFISH_ARGS),
}));
ipcMain.handle("appearance:set", (_event, appearance) => {
  if (!APPEARANCES.includes(appearance)) return { ok: false };
  writeState({ appearance });
  applyAppearance(appearance);
  return { ok: true };
});
ipcMain.handle("settings:downloaded", (_event, modelId) =>
  MODEL_ID.test(String(modelId)) ? isDownloaded(String(modelId)) : false,
);
ipcMain.handle("settings:set", (_event, next, sessionId) => {
  const error = validateSettings(next);
  if (error) return { ok: false, error };
  writeState({ settings: { model: next.model, effort: next.effort, mode: next.mode } });
  const workspace = currentWorkspace || readState().workspace;
  if (workspace && fs.existsSync(workspace)) {
    const resume = typeof sessionId === "string" && /^[\w-]+$/.test(sessionId) ? sessionId : null;
    startBackend(workspace, resume);
    win?.webContents.send("backend:restarted");
  }
  return { ok: true };
});
ipcMain.handle("backend:restart", async () => {
  startBackend(currentWorkspace || readState().workspace || os.homedir());
  return { ok: true };
});

app.whenReady().then(() => {
  nativeTheme.themeSource = themeSource(currentAppearance());
  nativeTheme.on("updated", () => win?.setBackgroundColor(windowBackground()));
  buildMenu();
  const workspace = process.env.DRAGONFISH_WORKSPACE || readState().workspace;
  if (workspace && fs.existsSync(workspace)) startBackend(workspace);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", stopBackend);
