// Monaco (VS Code's editor component), bundled locally: no CDN, works offline and under the
// app's Content Security Policy. Only the core editor and syntax colouring are loaded.

import { loader } from "@monaco-editor/react";
import { type ThemeId, useCurrentTheme } from "./theme";
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/basic-languages/monaco.contribution";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// One editor theme per app theme (colours from styles.css): [base, background, line highlight,
// line numbers, comment, keyword, string, number].
const EDITOR_THEMES: Record<ThemeId, ["vs" | "vs-dark", string, string, string, string, string, string, string]> = {
  pearl: ["vs-dark", "#0b0a09", "#161512", "#5a544b", "8a8276", "d8b26a", "c7e0a8", "f2a65a"],
  sumi: ["vs", "#f3ede3", "#ebe4d8", "#9d9283", "6e655b", "a11d26", "2f6b35", "9a4512"],
  crimson: ["vs-dark", "#0f0d10", "#19161a", "#5a5054", "8a807b", "ef6a6e", "a6e3b0", "f2a65a"],
  silver: ["vs-dark", "#0d0f12", "#15181c", "#50565f", "80868f", "f7f5ef", "b9dcc2", "e9b872"],
  storm: ["vs-dark", "#120f0f", "#1c1817", "#5c5248", "8f8475", "e8554f", "c4d8a6", "f2a65a"],
  abyss: ["vs-dark", "#081120", "#0f1b31", "#3a5272", "7189a9", "8cc2f4", "9be3c6", "f2b15a"],
};

for (const [id, [base, background, lineHighlight, lineNumber, comment, keyword, string, number]] of Object.entries(EDITOR_THEMES)) {
  monaco.editor.defineTheme(`dragonfish-${id}`, {
    base,
    inherit: true,
    rules: [
      { token: "comment", foreground: comment, fontStyle: "italic" },
      { token: "keyword", foreground: keyword },
      { token: "string", foreground: string },
      { token: "number", foreground: number },
    ],
    colors: {
      "editor.background": background,
      "editor.lineHighlightBackground": lineHighlight,
      "editorLineNumber.foreground": lineNumber,
      "editorGutter.background": background,
    },
  });
}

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

/** The editor theme matching the app's current theme. */
export function useMonacoTheme(): string {
  return `dragonfish-${useCurrentTheme()}`;
}
