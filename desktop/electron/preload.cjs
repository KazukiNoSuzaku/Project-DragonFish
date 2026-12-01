// The only bridge between the page and Electron. The page gets these few functions and
// nothing else: no Node.js, no file system, no shell.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dragonfish", {
  platform: process.platform, // "win32" | "darwin" | "linux": wording, shortcuts, title bar
  getBackend: () => ipcRenderer.invoke("backend:info"),
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  chooseWorkspace: () => ipcRenderer.invoke("workspace:choose"),
  restartBackend: () => ipcRenderer.invoke("backend:restart"),
  stopBackend: () => ipcRenderer.invoke("backend:stop"),
  locateCli: () => ipcRenderer.invoke("cli:locate"),
  onBackendExit: (callback) =>
    ipcRenderer.on("backend:exit", (_event, message, kind) => callback(message, kind)),
  onBackendRestarted: (callback) => ipcRenderer.on("backend:restarted", () => callback()),
  onBackendStatus: (callback) => ipcRenderer.on("backend:status", (_event, message) => callback(message)),
  onBackendDownload: (callback) => ipcRenderer.on("backend:download", (_event, progress) => callback(progress)),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setAppearance: (appearance) => ipcRenderer.invoke("appearance:set", appearance),
  isDownloaded: (modelId, modelsDir) => ipcRenderer.invoke("settings:downloaded", modelId, modelsDir),
  pickModelsDir: () => ipcRenderer.invoke("settings:pickModelsDir"),
  freeSpace: (dir) => ipcRenderer.invoke("settings:freeSpace", dir),
  saveSettings: (settings, sessionId) => ipcRenderer.invoke("settings:set", settings, sessionId),
  onOpenSettings: (callback) => ipcRenderer.on("settings:open", () => callback()),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  dismissTip: (tip) => ipcRenderer.invoke("tips:dismiss", tip),
  popupMenu: (x, y) => ipcRenderer.invoke("menu:popup", x, y),
  onUpdateReady: (callback) => ipcRenderer.on("update:ready", (_event, version) => callback(version)),
  installUpdate: () => ipcRenderer.invoke("update:install"),
});
