// Monaco (VS Code's editor component), bundled locally: no CDN, works offline and under the
// app's Content Security Policy. Only the core editor and syntax colouring are loaded.

import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/basic-languages/monaco.contribution";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme("dragonfish", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "64748b", fontStyle: "italic" },
    { token: "keyword", foreground: "2dd4bf" },
    { token: "string", foreground: "fbbf24" },
    { token: "number", foreground: "f97316" },
  ],
  colors: {
    "editor.background": "#0d1626",
    "editor.lineHighlightBackground": "#13203a",
    "editorLineNumber.foreground": "#334155",
    "editorGutter.background": "#0d1626",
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
