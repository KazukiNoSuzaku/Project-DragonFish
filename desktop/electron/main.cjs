// DragonFish desktop: Electron main process.
//
// Starts the Python backend (`dragonfish serve`) with a random secret token, waits for its
// "ready" line, and opens the window. The renderer gets the port and token through the
// preload bridge, never through the page itself.

const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const SMOKE = process.env.DRAGONFISH_SMOKE; // folder for screenshots in an automated check
const STATE_FILE = () => path.join(app.getPath("userData"), "state.json");

let win = null;
let backend = null; // { proc, info: Promise<{port, token, workspace}> }
let lastBackendError = null; // shown to the user if the backend crashed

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

// -------------------------------------------------------------------- backend

function findDragonfish() {
  if (process.env.DRAGONFISH_BIN) return process.env.DRAGONFISH_BIN;
  const local = path.join(os.homedir(), ".local", "bin", "dragonfish");
  return fs.existsSync(local) ? local : "dragonfish";
}

function startBackend(workspace) {
  stopBackend();
  lastBackendError = null;
  const token = crypto.randomBytes(32).toString("base64url");
  const extra = (process.env.DRAGONFISH_ARGS || "--local").split(" ").filter(Boolean);
  const args = ["serve", ...extra, "--workspace", workspace];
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
      for (const line of buffer.split("\n")) {
        try {
          const msg = JSON.parse(line);
          if (msg.ready) resolve({ port: msg.port, token, workspace });
        } catch {
          /* not the ready line */
        }
      }
    });
    proc.on("error", (err) =>
      reject(new Error(`Could not start "dragonfish": ${err.message}. Is it installed?`)),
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
    backgroundColor: "#0b1220",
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
    { role: "appMenu" },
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
ipcMain.handle("backend:restart", async () => {
  const { workspace } = readState();
  startBackend(workspace || os.homedir());
  return { ok: true };
});

app.whenReady().then(() => {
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
