import Editor from "@monaco-editor/react";
import { useEffect, useMemo, useState } from "react";
import { languageFor, useMonacoTheme } from "../monaco";
import type { FileEntry, MemoryFile } from "../protocol";

type Tab = "files" | "memory";

interface Props {
  tab: Tab;
  setTab: (tab: Tab) => void;
  files: FileEntry[];
  openFile: { path: string; content: string } | null;
  memory: { project: MemoryFile; user: MemoryFile } | null;
  onOpenFile: (path: string) => void;
  onCloseFile: () => void;
  onRefreshFiles: () => void;
  onLoadMemory: () => void;
  onSaveMemory: (scope: "project" | "user", content: string) => void;
}

interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  children: TreeNode[];
}

function buildTree(entries: FileEntry[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", dir: true, children: [] };
  const byPath = new Map<string, TreeNode>([["", root]]);
  for (const e of entries) {
    const parts = e.path.split("/");
    const name = parts.pop()!;
    const parent = byPath.get(parts.join("/")) ?? root;
    const node: TreeNode = { name, path: e.path, dir: e.dir, children: [] };
    parent.children.push(node);
    if (e.dir) byPath.set(e.path, node);
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    nodes.forEach((n) => sort(n.children));
  };
  sort(root.children);
  return root.children;
}

function Tree({ nodes, depth, open, toggle, onOpen, active }: {
  nodes: TreeNode[];
  depth: number;
  open: Set<string>;
  toggle: (p: string) => void;
  onOpen: (p: string) => void;
  active: string | null;
}) {
  return (
    <>
      {nodes.map((n) => (
        <div key={n.path}>
          <div
            className={`tree-row ${n.path === active ? "active" : ""}`}
            style={{ paddingLeft: 10 + depth * 14 }}
            onClick={() => (n.dir ? toggle(n.path) : onOpen(n.path))}
          >
            <span className="tree-icon">{n.dir ? (open.has(n.path) ? "▾" : "▸") : "·"}</span>
            <span className={n.dir ? "tree-dir" : "tree-file"}>{n.name}</span>
          </div>
          {n.dir && open.has(n.path) && (
            <Tree nodes={n.children} depth={depth + 1} open={open} toggle={toggle} onOpen={onOpen} active={active} />
          )}
        </div>
      ))}
    </>
  );
}

function MemoryEditor({ label, hint, file, onSave }: {
  label: string;
  hint: string;
  file: MemoryFile;
  onSave: (content: string) => void;
}) {
  const [text, setText] = useState(file.content);
  useEffect(() => setText(file.content), [file.content]);
  const dirty = text !== file.content;
  return (
    <div className="memory-block">
      <div className="memory-head">
        <div>
          <div className="memory-label">{label}</div>
          <div className="memory-path">{file.path}</div>
        </div>
        <button className="btn primary small" disabled={!dirty} onClick={() => onSave(text)}>
          {dirty ? "Save" : "Saved"}
        </button>
      </div>
      <div className="memory-hint">{hint}</div>
      <textarea className="memory-text" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
    </div>
  );
}

export function RightPanel(props: Props) {
  const tree = useMemo(() => buildTree(props.files), [props.files]);
  const monacoTheme = useMonacoTheme();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (p: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });

  useEffect(() => {
    if (props.tab === "memory") props.onLoadMemory();
  }, [props.tab]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="right-panel">
      <div className="tabs drag">
        <button className={props.tab === "files" ? "active" : ""} onClick={() => props.setTab("files")}>
          Files
        </button>
        <button className={props.tab === "memory" ? "active" : ""} onClick={() => props.setTab("memory")}>
          Memory
        </button>
        {props.tab === "files" && (
          <button className="tab-action" onClick={props.onRefreshFiles} title="Refresh">
            ↻
          </button>
        )}
      </div>

      {props.tab === "files" && (
        <div className="files">
          <div className={`tree ${props.openFile ? "compact" : ""}`}>
            {tree.length === 0 ? <div className="empty">This folder is empty.</div> : (
              <Tree nodes={tree} depth={0} open={open} toggle={toggle} onOpen={props.onOpenFile} active={props.openFile?.path ?? null} />
            )}
          </div>
          {props.openFile && (
            <div className="viewer">
              <div className="viewer-head">
                <span>{props.openFile.path}</span>
                <button className="link" onClick={props.onCloseFile}>close</button>
              </div>
              <Editor
                height="100%"
                theme={monacoTheme}
                path={props.openFile.path}
                language={languageFor(props.openFile.path)}
                value={props.openFile.content}
                options={{
                  readOnly: true,
                  minimap: { enabled: false },
                  fontSize: 12.5,
                  scrollBeyondLastLine: false,
                  renderLineHighlight: "none",
                  automaticLayout: true,
                }}
              />
            </div>
          )}
        </div>
      )}

      {props.tab === "memory" && (
        <div className="memory">
          {!props.memory ? (
            <div className="empty">Loading…</div>
          ) : (
            <>
              <MemoryEditor
                label="Project memory"
                hint="DRAGONFISH.md in this folder: how to run and test it, conventions, structure."
                file={props.memory.project}
                onSave={(c) => props.onSaveMemory("project", c)}
              />
              <MemoryEditor
                label="Personal memory"
                hint="Your preferences across every project."
                file={props.memory.user}
                onSave={(c) => props.onSaveMemory("user", c)}
              />
              <div className="memory-hint">Memory is loaded when a conversation starts. Start a new chat to pick up edits.</div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
