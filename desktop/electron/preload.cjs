// The only bridge between the page and Electron. The page gets these few functions and
// nothing else: no Node.js, no file system, no shell.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dragonfish", {
  getBackend: () => ipcRenderer.invoke("backend:info"),
  chooseWorkspace: () => ipcRenderer.invoke("workspace:choose"),
  restartBackend: () => ipcRenderer.invoke("backend:restart"),
  onBackendExit: (callback) => ipcRenderer.on("backend:exit", (_event, message) => callback(message)),
  onBackendRestarted: (callback) => ipcRenderer.on("backend:restarted", () => callback()),
  onBackendStatus: (callback) => ipcRenderer.on("backend:status", (_event, message) => callback(message)),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setAppearance: (appearance) => ipcRenderer.invoke("appearance:set", appearance),
  isDownloaded: (modelId) => ipcRenderer.invoke("settings:downloaded", modelId),
  saveSettings: (settings, sessionId) => ipcRenderer.invoke("settings:set", settings, sessionId),
  onOpenSettings: (callback) => ipcRenderer.on("settings:open", () => callback()),
});
