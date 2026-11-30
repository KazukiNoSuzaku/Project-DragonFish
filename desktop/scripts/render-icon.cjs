// Render assets/icon.svg to build/icon.png (1024x1024, transparent corners) for packaging.
// Uses Electron's own Chromium, so it needs no image tools: npm run icon
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const svg = fs.readFileSync(path.join(root, "assets", "icon.svg"), "utf8");
const out = path.join(root, "build", "icon.png");

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    backgroundColor: "#00000000",
    frame: false,
    useContentSize: true,
    webPreferences: { offscreen: true },
  });
  const html = `<!doctype html><html style="background:transparent"><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  const sized = image.resize({ width: 1024, height: 1024 });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, sized.toPNG());
  console.log(`wrote ${out}`);
  app.quit();
});
