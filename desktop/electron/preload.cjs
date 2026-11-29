// The only bridge between the page and Electron. The page gets these few functions and
// nothing else: no Node.js, no file system, no shell.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dragonfish", {
  getBackend: () => ipcRenderer.invoke("backend:info"),
  chooseWorkspace: () => ipcRenderer.invoke("workspace:choose"),
  restartBackend: () => ipcRenderer.invoke("backend:restart"),
  onBackendExit: (callback) => ipcRenderer.on("backend:exit", (_event, message) => callback(message)),
  onBackendRestarted: (callback) => ipcRenderer.on("backend:restarted", () => callback()),
});
