// Monaco (VS Code's editor component), bundled locally: no CDN, works offline and under the
// app's Content Security Policy. Only the core editor and syntax colouring are loaded.

import { loader } from "@monaco-editor/react";
import { useEffect, useState } from "react";
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/basic-languages/monaco.contribution";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// Pearl Glow (dark) and Sumi Ink (light), matching styles.css.
monaco.editor.defineTheme("dragonfish-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "8a8276", fontStyle: "italic" },
    { token: "keyword", foreground: "d8b26a" },
    { token: "string", foreground: "c7e0a8" },
    { token: "number", foreground: "f2a65a" },
  ],
  colors: {
    "editor.background": "#0b0a09",
    "editor.lineHighlightBackground": "#161512",
    "editorLineNumber.foreground": "#5a544b",
    "editorGutter.background": "#0b0a09",
  },
});

monaco.editor.defineTheme("dragonfish-light", {
  base: "vs",
  inherit: true,
  rules: [
    { token: "comment", foreground: "6e655b", fontStyle: "italic" },
    { token: "keyword", foreground: "a11d26" },
    { token: "string", foreground: "2f6b35" },
    { token: "number", foreground: "9a4512" },
  ],
  colors: {
    "editor.background": "#f3ede3",
    "editor.lineHighlightBackground": "#ebe4d8",
    "editorLineNumber.foreground": "#9d9283",
    "editorGutter.background": "#f3ede3",
  },
});

loader.config({ monaco });

const EXT: Record<string, string> = {
  py: "python", ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript",
  cjs: "javascript", mjs: "javascript", json: "json", md: "markdown", html: "html", css: "css",
  sh: "shell", toml: "ini", yaml: "yaml", yml: "yaml", rs: "rust", go: "go", java: "java",
  c: "c", h: "c", cpp: "cpp", sql: "sql", txt: "plaintext",
};

export function languageFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return EXT[ext] ?? "plaintext";
}

/** The Monaco theme for the current appearance (follows macOS or the Appearance setting). */
export function useMonacoTheme(): string {
  const query = "(prefers-color-scheme: light)";
  const [light, setLight] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setLight(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return light ? "dragonfish-light" : "dragonfish-dark";
}
