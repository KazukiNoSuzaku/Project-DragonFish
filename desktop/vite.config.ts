import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// A strict Content Security Policy for the packaged app: the page may only load its own
// files and talk to the local DragonFish backend. (Skipped in dev: Vite's hot reload needs more.)
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src ws://127.0.0.1:*",
  "worker-src 'self' blob:",
].join("; ");

const csp = (): Plugin => ({
  name: "dragonfish-csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

export default defineConfig({
  base: "./", // relative paths, so the built app loads from file://
  plugins: [react(), csp()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 6000 },
});
