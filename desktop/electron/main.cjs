// DragonFish desktop: Electron main process.
//
// Starts the Python backend (`dragonfish serve`) with a random secret token, waits for its
// "ready" line, and opens the window. The renderer gets the port and token through the
// preload bridge, never through the page itself. Everything OS-specific is in ./platform/.

const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, shell } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const platform = require("./platform/index.cjs");
const { isDownloaded } = require("./platform/shared.cjs");

// `npm run dev` starts Electron with --dev (one script for every shell); never when packaged.
const DEV_URL =
  process.env.VITE_DEV_SERVER_URL ||
  (!app.isPackaged && process.argv.includes("--dev") ? "http://127.0.0.1:5173" : undefined);
const SMOKE = process.env.DRAGONFISH_SMOKE; // folder for screenshots in an automated check
const STATE_FILE = () => path.join(app.getPath("userData"), "state.json");
// Automated checks use their own app data, so they never change the user's settings.
if (SMOKE) app.setPath("userData", path.join(SMOKE, "userdata"));

// One copy of the app at a time: a second launch focuses the first window instead of
// starting another backend (and loading a second multi-GB model into memory).
const primaryInstance = Boolean(SMOKE) || app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

let win = null;
let backend = null; // { proc, info: Promise<{port, token, workspace}> }
let lastBackendError = null; // { message, kind } shown to the user if the backend stopped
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

// Model presets shown in Settings (per OS). Any other Hugging Face model can be typed in.
const MODEL_PRESETS = platform.modelPresets;
const DEFAULT_SETTINGS = { model: "auto", effort: "high", mode: "ask", modelsDir: null };
const EFFORTS = ["low", "medium", "high"];
// Themes: "system" follows the OS (Sumi Ink when light, Pearl Glow when dark); Sumi Ink is
// the only light theme. The page applies the colours; here we set the window background, the
// native light/dark look (scrollbars, menus) and, on Windows, the title-bar buttons to match.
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

function resolvedTheme() {
  const appearance = currentAppearance();
  if (appearance !== "system") return appearance;
  return nativeTheme.shouldUseDarkColors ? "pearl" : "sumi";
}

function windowBackground() {
  return THEME_BACKGROUND[resolvedTheme()];
}

// The window buttons Windows draws over the page: the theme's background, readable symbols.
function chromeColors() {
  const light = resolvedTheme() === "sumi";
  return { color: windowBackground(), symbolColor: light ? "#3b3128" : "#d8d2c6" };
}

function refreshWindowColors() {
  if (!win) return;
  win.setBackgroundColor(windowBackground());
  platform.updateWindowChrome(win, chromeColors());
}

function applyAppearance(appearance) {
  nativeTheme.themeSource = themeSource(appearance);
  refreshWindowColors();
}

const MODES = ["ask", "auto-edit", "yolo"];
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const validModel = (id) => id === "auto" || MODEL_ID.test(id || "");

function dataDir() {
  return process.env.DRAGONFISH_HOME || path.join(os.homedir(), ".dragonfish");
}

function modelsDir(settings = currentSettings()) {
  return settings.modelsDir || path.join(dataDir(), "models");
}

function presetDownloaded(modelId, settings = currentSettings()) {
  const preset = MODEL_PRESETS.find((p) => p.id === modelId) || { id: modelId };
  return modelId !== "auto" && isDownloaded(modelsDir(settings), preset, platform.weightsFormat);
}

function currentSettings() {
  const saved = readState().settings || {};
  return {
    model: validModel(saved.model) ? saved.model : DEFAULT_SETTINGS.model,
    effort: EFFORTS.includes(saved.effort) ? saved.effort : DEFAULT_SETTINGS.effort,
    mode: MODES.includes(saved.mode) ? saved.mode : DEFAULT_SETTINGS.mode,
    modelsDir: typeof saved.modelsDir === "string" && path.isAbsolute(saved.modelsDir) ? saved.modelsDir : null,
  };
}

function validateSettings(next) {
  if (!next || typeof next !== "object") return "Invalid settings.";
  if (!validModel(next.model)) {
    return `The model must be "Automatic" or a Hugging Face id like ${MODEL_PRESETS[1].id}.`;
  }
  if (!EFFORTS.includes(next.effort)) return "Unknown effort level.";
  if (!MODES.includes(next.mode)) return "Unknown permission mode.";
  if (next.modelsDir != null && (typeof next.modelsDir !== "string" || !path.isAbsolute(next.modelsDir))) {
    return "The models folder must be a full path.";
  }
  return null;
}

function settingsArgs() {
  // DRAGONFISH_ARGS overrides everything (for development).
  if (process.env.DRAGONFISH_ARGS) return process.env.DRAGONFISH_ARGS.split(" ").filter(Boolean);
  const s = currentSettings();
  const args = ["--local", "--effort", s.effort, "--mode", s.mode];
  if (s.model !== "auto") args.push("--local-model", s.model); // otherwise sized to this machine
  if (s.modelsDir) args.push("--models-dir", s.modelsDir);
  return args;
}

// Free space on the drive holding `dir` (or its nearest existing parent), in GB.
function freeSpaceGb(dir) {
  let current = dir;
  while (current && !fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  try {
    const stats = fs.statfsSync(current);
    return Math.round(((stats.bavail * stats.bsize) / 1024 ** 3) * 10) / 10;
  } catch {
    return null;
  }
}

// -------------------------------------------------------------------- backend

function findDragonfish() {
  if (process.env.DRAGONFISH_BIN) return process.env.DRAGONFISH_BIN;
  const chosen = readState().cliPath; // picked with "Locate dragonfish…" on the setup screen
  if (typeof chosen === "string" && fs.existsSync(chosen)) return chosen;
  return platform.cliCandidates().find((p) => fs.existsSync(p)) || "dragonfish";
}

// The environment for the backend, with the platform's tool folders added to PATH. Windows
// spells the variable "Path"; setting a second "PATH" would leave the child with two.
function backendEnv(token) {
  const env = { ...process.env, DRAGONFISH_SERVER_TOKEN: token };
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  env[key] = [...platform.extraPath(), env[key] || ""].filter(Boolean).join(path.delimiter);
  return env;
}

// Why the backend could not start, as a kind the page can show a screen for.
function failure(message, kind = "error") {
  return Object.assign(new Error(message), { kind });
}

function startBackend(workspace, resume) {
  stopBackend();
  lastBackendError = null;
  currentWorkspace = workspace;
  const token = crypto.randomBytes(32).toString("base64url");
  const args = ["serve", ...settingsArgs(), "--workspace", workspace];
  if (resume) args.push("--resume", resume);

  const proc = spawn(findDragonfish(), args, {
    env: backendEnv(token),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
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
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue; // not one of our JSON lines
        }
        if (msg.ready) resolve({ port: msg.port, token, workspace });
        if (msg.status) win?.webContents.send("backend:status", String(msg.status));
        if (msg.download) win?.webContents.send("backend:download", msg.download);
      }
    });
    proc.on("error", (err) =>
      reject(
        failure(
          `Could not start the "dragonfish" command (${err.message}). The app runs the ` +
            "DragonFish engine, so install that first.",
          err.code === "ENOENT" ? "missing-cli" : "error",
        ),
      ),
    );
    proc.on("exit", (code) => {
      // An engine older than the app does not know the newer flags it is given, or was
      // installed before a dependency the app's backend needs (e.g. fastapi).
      const kind = /unrecognized arguments|invalid choice|No module named/.test(stderr) ? "too-old" : "error";
      const error = failure(`The DragonFish backend stopped (exit code ${code}).\n${stderr.trim()}`, kind);
      reject(error);
      if (backend && backend.proc === proc) {
        backend = null;
        lastBackendError = { message: error.message, kind };
        win?.webContents.send("backend:exit", error.message, kind);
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
    platform.stopProcessTree(proc);
  }
}

function restartBackend(resume) {
  const workspace = currentWorkspace || readState().workspace;
  if (!workspace || !fs.existsSync(workspace)) return false;
  startBackend(workspace, resume);
  win?.webContents.send("backend:restarted");
  return true;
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
    ...platform.windowOptions(chromeColors()),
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
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(DEV_URL || "file://")) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  if (SMOKE) runSmoke();
}

function buildMenu() {
  const openSettings = {
    label: "Settings…",
    accelerator: "CmdOrCtrl+,",
    click: () => win?.webContents.send("settings:open"),
  };
  const openFolder = {
    label: "Open Folder…",
    accelerator: "CmdOrCtrl+O",
    click: async () => {
      if (await chooseWorkspace()) win?.webContents.send("backend:restarted");
    },
  };
  const help = {
    role: "help",
    submenu: [
      {
        label: "DragonFish on GitHub",
        click: () => shell.openExternal("https://github.com/KazukiNoSuzaku/Project-DragonFish"),
      },
      { type: "separator" },
      { role: "about" },
    ],
  };
  const template =
    platform.menuStyle === "menubar"
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              openSettings,
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
          { label: "File", submenu: [openFolder, { type: "separator" }, { role: "close" }] },
          { role: "editMenu" },
          { role: "viewMenu" },
          { role: "windowMenu" },
        ]
      : [
          // Windows: no app-name menu; Settings lives in File, as in most Windows apps.
          {
            label: "File",
            submenu: [openFolder, { type: "separator" }, openSettings, { type: "separator" }, { role: "quit", label: "Exit" }],
          },
          { role: "editMenu" },
          { role: "viewMenu" },
          help,
        ];
  // Set even when there is no menu bar: the menu's accelerators are the app's shortcuts.
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------------- updates

// Windows: check GitHub Releases on launch, download in the background, and let the user
// restart when it is ready. Only for installed builds, and only where the OS allows
// unsigned self-updates (not macOS without a Developer ID).
let updater = null;

function checkForUpdates() {
  if (!app.isPackaged || SMOKE || !platform.autoUpdate) return;
  try {
    ({ autoUpdater: updater } = require("electron-updater"));
  } catch {
    return; // not bundled (e.g. a development build)
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("update-downloaded", (event) => win?.webContents.send("update:ready", event.version));
  updater.on("error", () => {}); // offline, rate-limited: try again next launch
  updater.checkForUpdates().catch(() => {});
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
  if (!backend) {
    return lastBackendError
      ? { error: lastBackendError.message, kind: lastBackendError.kind }
      : { error: "The backend is not running.", kind: "no-workspace" };
  }
  try {
    return await backend.info;
  } catch (err) {
    return { error: err.message, kind: err.kind || "error" };
  }
});
ipcMain.handle("workspace:choose", async () => {
  const info = await chooseWorkspace();
  return info ? { ok: true } : { ok: false };
});
ipcMain.handle("app:info", () => ({
  platform: platform.name,
  version: app.getVersion(),
  installSteps: platform.installSteps,
  updateSteps: platform.updateSteps,
  cudaCommand: platform.cudaCommand,
  modelHelp: platform.modelHelp,
  cliPath: findDragonfish(),
  dismissedTips: Array.isArray(readState().dismissedTips) ? readState().dismissedTips : [],
}));
ipcMain.handle("settings:get", () => {
  const settings = currentSettings();
  const dir = modelsDir(settings);
  return {
    settings,
    appearance: currentAppearance(),
    defaults: DEFAULT_SETTINGS,
    presets: MODEL_PRESETS.map((p) => ({ ...p, downloaded: presetDownloaded(p.id, settings) })),
    modelsDir: dir,
    defaultModelsDir: path.join(dataDir(), "models"),
    freeSpaceGb: freeSpaceGb(dir),
    overridden: Boolean(process.env.DRAGONFISH_ARGS),
  };
});
ipcMain.handle("appearance:set", (_event, appearance) => {
  if (!APPEARANCES.includes(appearance)) return { ok: false };
  writeState({ appearance });
  applyAppearance(appearance);
  return { ok: true };
});
ipcMain.handle("settings:downloaded", (_event, modelId, dir) => {
  if (!validModel(String(modelId))) return false;
  const settings = { ...currentSettings(), modelsDir: typeof dir === "string" && path.isAbsolute(dir) ? dir : null };
  return presetDownloaded(String(modelId), settings);
});
ipcMain.handle("settings:pickModelsDir", async () => {
  const result = await dialog.showOpenDialog(win, {
    title: "Choose a folder for models",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const dir = result.filePaths[0];
  return { dir, freeSpaceGb: freeSpaceGb(dir) };
});
ipcMain.handle("settings:freeSpace", (_event, dir) =>
  typeof dir === "string" && path.isAbsolute(dir) ? freeSpaceGb(dir) : null,
);
ipcMain.handle("settings:set", (_event, next, sessionId) => {
  const error = validateSettings(next);
  if (error) return { ok: false, error };
  writeState({
    settings: { model: next.model, effort: next.effort, mode: next.mode, modelsDir: next.modelsDir || null },
  });
  const resume = typeof sessionId === "string" && /^[\w-]+$/.test(sessionId) ? sessionId : null;
  restartBackend(resume);
  return { ok: true };
});
ipcMain.handle("backend:restart", async () => {
  startBackend(currentWorkspace || readState().workspace || os.homedir());
  return { ok: true };
});
ipcMain.handle("backend:stop", () => {
  stopBackend(); // e.g. a download cancelled from the progress screen
  lastBackendError = { message: "The engine was stopped.", kind: "error" };
});
ipcMain.handle("cli:locate", async () => {
  const result = await dialog.showOpenDialog(win, {
    title: "Locate the dragonfish command",
    properties: ["openFile"],
    filters: platform.cliFileFilters,
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false };
  writeState({ cliPath: result.filePaths[0] });
  return { ok: restartBackend(null) };
});
ipcMain.handle("clipboard:write", (_event, text) => {
  if (typeof text === "string" && text.length < 10_000) clipboard.writeText(text);
});
ipcMain.handle("tips:dismiss", (_event, tip) => {
  if (typeof tip !== "string" || !/^[\w-]+$/.test(tip)) return;
  const dismissed = new Set(readState().dismissedTips || []);
  dismissed.add(tip);
  writeState({ dismissedTips: [...dismissed] });
});
ipcMain.handle("menu:popup", (_event, x, y) => {
  const menu = Menu.getApplicationMenu();
  if (menu && win) menu.popup({ window: win, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) });
});
ipcMain.handle("update:install", () => updater?.quitAndInstall());

if (primaryInstance) {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    nativeTheme.themeSource = themeSource(currentAppearance());
    nativeTheme.on("updated", refreshWindowColors);
    buildMenu();
    const workspace = process.env.DRAGONFISH_WORKSPACE || readState().workspace;
    if (workspace && fs.existsSync(workspace)) startBackend(workspace);
    createWindow();
    checkForUpdates();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on("window-all-closed", () => app.quit());
app.on("before-quit", stopBackend);
