import { useEffect, useState } from "react";
import type { TranscriptTool } from "../protocol";
import { Diff } from "./Diff";

const PREVIEW_LINES = 12;

export function summarize(input: Record<string, unknown>): string {
  for (const key of ["command", "path", "url", "query", "pattern", "fact"]) {
    const value = input[key];
    if (typeof value === "string") return value.replace(/\s+/g, " ");
  }
  const json = JSON.stringify(input);
  return json === "{}" ? "" : json;
}

const ICONS: Record<string, string> = {
  read_file: "📄",
  write_file: "✎",
  edit_file: "✎",
  list_dir: "▤",
  grep: "⌕",
  bash: "❯",
  remember: "✦",
};

export function ToolCard({ tool, onOpenFile }: { tool: TranscriptTool & { running?: boolean }; onOpenFile: (p: string) => void }) {
  const isDiff = tool.display?.kind === "diff" && typeof tool.display.diff === "string";
  const [open, setOpen] = useState(isDiff || tool.is_error);
  // The diff (or an error) arrives after the card first appears: open the card when it does.
  useEffect(() => {
    if (isDiff || tool.is_error) setOpen(true);
  }, [isDiff, tool.is_error]);
  const output = tool.output ?? "";
  const lines = output.split("\n");
  const [all, setAll] = useState(false);
  const path = typeof tool.input.path === "string" ? tool.input.path : null;
  const status = tool.running ? "running" : tool.is_error ? "error" : "ok";

  return (
    <div className={`tool-card ${status}`}>
      <button className="tool-head" onClick={() => setOpen(!open)}>
        <span className={`tool-status ${status}`}>{tool.running ? <span className="spinner" /> : tool.is_error ? "✕" : "✓"}</span>
        <span className="tool-icon">{ICONS[tool.name] ?? "◆"}</span>
        <span className="tool-name">{tool.name}</span>
        <span className="tool-args">{summarize(tool.input)}</span>
        <span className="tool-toggle">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="tool-body">
          {isDiff ? (
            <Diff diff={tool.display!.diff as string} />
          ) : tool.output === null ? (
            <div className="tool-pending">Running…</div>
          ) : (
            <pre className="tool-output">
              {(all ? lines : lines.slice(0, PREVIEW_LINES)).join("\n") || "(no output)"}
              {!all && lines.length > PREVIEW_LINES && (
                <button className="link" onClick={() => setAll(true)}>
                  {"\n"}show {lines.length - PREVIEW_LINES} more lines
                </button>
              )}
            </pre>
          )}
          {path && !tool.running && ["write_file", "edit_file", "read_file"].includes(tool.name) && !tool.is_error && (
            <button className="link open-file" onClick={() => onOpenFile(path)}>
              Open {path}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
