import type { SessionMeta } from "../protocol";
import { shortcut } from "../platform";
import { Logo } from "./Logo";

function ago(iso: string): string {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function folderName(path: string): string {
  // The workspace is a native absolute path: "/" on macOS, "\" on Windows.
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

interface Props {
  sessions: SessionMeta[];
  currentId: string | null;
  workspace: string | null;
  busy: boolean;
  onNew: () => void;
  onResume: (id: string) => void;
  onDelete: (id: string) => void;
  onChooseWorkspace: () => void;
  onSettings: () => void;
}

export function Sidebar(props: Props) {
  const { sessions, currentId, workspace, busy } = props;
  return (
    <aside className="sidebar">
      <div className="brand drag">
        <Logo size={44} decor={false} />
        <div>
          <div className="brand-name">DragonFish</div>
          <div className="brand-sub">coding agent</div>
        </div>
      </div>

      <button className="new-chat" onClick={props.onNew} disabled={busy}>
        <span>＋</span> New chat
      </button>

      <div className="section-label">Conversations</div>
      <nav className="sessions">
        {sessions.length === 0 && <div className="empty">No saved conversations yet.</div>}
        {sessions.map((s) => (
          <div
            key={s.id}
            className={`session ${s.id === currentId ? "active" : ""}`}
            onClick={() => !busy && s.id !== currentId && props.onResume(s.id)}
            title={s.title}
          >
            <div className="session-title">{s.title || "Untitled"}</div>
            <div className="session-meta">
              {ago(s.updated)} · {s.message_count} msgs
            </div>
            {s.id !== currentId && (
              <button
                className="session-delete"
                title="Delete conversation"
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm(`Delete "${s.title || "Untitled"}"?`)) props.onDelete(s.id);
                }}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        <button className="workspace" onClick={props.onChooseWorkspace} disabled={busy} title={workspace ?? ""}>
          <span className="workspace-icon">▣</span>
          <span className="workspace-name">{workspace ? folderName(workspace) : "Open folder…"}</span>
          <span className="workspace-change">change</span>
        </button>
        <button className="gear" onClick={props.onSettings} title={`Settings (${shortcut(",")})`} aria-label="Settings">
          ⚙
        </button>
      </div>
    </aside>
  );
}
