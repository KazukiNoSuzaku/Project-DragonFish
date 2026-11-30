import { shortcut } from "../platform";
import type { Mode } from "../protocol";

interface Props {
  model: string;
  mode: Mode;
  contextTokens: number;
  contextLimit: number;
  costUsd: number;
  provider: string;
  panelOpen: boolean;
  onMode: (mode: Mode) => void;
  onTogglePanel: () => void;
  onSettings: () => void;
}

function k(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function StatusBar(p: Props) {
  const pct = p.contextLimit ? Math.min(100, (p.contextTokens / p.contextLimit) * 100) : 0;
  return (
    <footer className="status-bar">
      <button className="status-item model" onClick={p.onSettings} title={`Change model (${shortcut(",")})`}>
        <span className="pulse" /> {p.model}
      </button>
      <label className="status-item">
        mode
        <select value={p.mode} onChange={(e) => p.onMode(e.target.value as Mode)}>
          <option value="ask">ask</option>
          <option value="auto-edit">auto-edit</option>
          <option value="yolo">yolo</option>
        </select>
      </label>
      <span className="status-item context" title="How full the model's context window is">
        context
        <span className="meter">
          <span className={`meter-fill ${pct > 70 ? "hot" : ""}`} style={{ width: `${pct}%` }} />
        </span>
        {k(p.contextTokens)} / {k(p.contextLimit)}
      </span>
      <span className="status-item">{p.provider === "local" ? "local · $0.00" : `$${p.costUsd.toFixed(3)}`}</span>
      <span className="spacer" />
      <button className="status-item toggle" onClick={p.onTogglePanel}>
        {p.panelOpen ? "hide panel ⇥" : "⇤ show panel"}
      </button>
    </footer>
  );
}
