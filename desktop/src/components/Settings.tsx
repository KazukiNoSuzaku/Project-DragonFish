// Settings: which local model to run, how hard it thinks, and the default permission mode.
// Saved by the Electron main process; saving restarts the backend and keeps the conversation.

import { useEffect, useState } from "react";
import type { AppSettings, Appearance, Mode, SettingsInfo } from "../protocol";
import { isAppearance, savedAppearance, setAppearance, THEMES } from "../theme";
import { Logo } from "./Logo";

const EFFORTS: { value: AppSettings["effort"]; label: string; note: string }[] = [
  { value: "high", label: "Thinking on", note: "Reasons step by step before acting. Best results; slower." },
  { value: "medium", label: "Thinking off", note: "Answers straight away. Faster; more mistakes on hard tasks." },
];

const MODES: { value: Mode; label: string; note: string }[] = [
  { value: "ask", label: "Ask", note: "Asks before changing files or running commands." },
  { value: "auto-edit", label: "Auto-edit", note: "Changes files freely; asks before running commands." },
  { value: "yolo", label: "Yolo", note: "Never asks. Use only in a throwaway folder." },
];

const CUSTOM = "custom";

interface Props {
  busy: boolean;
  onClose: () => void;
  onSave: (settings: AppSettings) => Promise<string | null>;
}

export function Settings({ busy, onClose, onSave }: Props) {
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [choice, setChoice] = useState<string>("");
  const [customId, setCustomId] = useState("");
  const [customDownloaded, setCustomDownloaded] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [appearance, setAppearanceState] = useState<Appearance>(savedAppearance());

  useEffect(() => {
    window.dragonfish?.getSettings().then((result) => {
      setInfo(result);
      setDraft(result.settings);
      if (isAppearance(result.appearance)) setAppearanceState(result.appearance);
      const preset = result.presets.some((p) => p.id === result.settings.model);
      setChoice(preset ? result.settings.model : CUSTOM);
      if (!preset) setCustomId(result.settings.model);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const model = choice === CUSTOM ? customId.trim() : choice;
  useEffect(() => {
    if (choice !== CUSTOM || !model) return setCustomDownloaded(null);
    const id = setTimeout(() => window.dragonfish?.isDownloaded(model).then(setCustomDownloaded), 250);
    return () => clearTimeout(id);
  }, [choice, model]);

  if (!info || !draft) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <span className="spinner" /> Loading settings…
        </div>
      </div>
    );
  }

  const next: AppSettings = { ...draft, model };
  const changed = JSON.stringify(next) !== JSON.stringify(info.settings);
  const preset = info.presets.find((p) => p.id === model);
  const needsDownload = preset ? !preset.downloaded : customDownloaded === false;

  const save = async () => {
    setSaving(true);
    setError(null);
    const problem = await onSave(next);
    setSaving(false);
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal settings" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>Settings</h2>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            ×
          </button>
        </header>

        {info.overridden && (
          <div className="settings-warning">
            DRAGONFISH_ARGS is set, so the backend ignores these settings until you unset it.
          </div>
        )}

        <section>
          <h3>Theme</h3>
          <div className="theme-grid">
            {THEMES.map((t) => (
              <button
                key={t.id}
                className={`theme-card ${t.id === "system" ? "system" : ""} ${appearance === t.id ? "selected" : ""}`}
                data-theme={t.id === "system" ? undefined : t.id}
                aria-pressed={appearance === t.id}
                onClick={() => {
                  setAppearanceState(t.id);
                  setAppearance(t.id); // applies now, no restart
                }}
              >
                {t.id === "system" ? (
                  <span className="theme-card-art">
                    <span className="theme-half" data-theme="sumi"><Logo size={34} /></span>
                    <span className="theme-half" data-theme="pearl"><Logo size={34} /></span>
                  </span>
                ) : (
                  <span className="theme-card-art">
                    <Logo size={34} />
                    <span className="swatches" aria-hidden="true">
                      <span style={{ background: "var(--accent)" }} />
                      <span style={{ background: "var(--text)" }} />
                      <span style={{ background: "var(--muted)" }} />
                    </span>
                  </span>
                )}
                <span className="theme-card-name">{t.label}</span>
                <span className="theme-card-note">{t.note}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Model</h3>
          <p className="settings-help">Runs on your Mac with MLX. A model is downloaded the first time you use it.</p>
          <div className="choice-list">
            {info.presets.map((p) => (
              <label key={p.id} className={`choice ${choice === p.id ? "selected" : ""}`}>
                <input type="radio" name="model" checked={choice === p.id} onChange={() => setChoice(p.id)} />
                <div>
                  <div className="choice-title">
                    {p.label}
                    {p.id === info.defaults.model && <span className="tag">default</span>}
                    <span className={`tag ${p.downloaded ? "ok" : ""}`}>{p.downloaded ? "downloaded" : p.size}</span>
                  </div>
                  <div className="choice-note">{p.note}</div>
                </div>
              </label>
            ))}
            <label className={`choice ${choice === CUSTOM ? "selected" : ""}`}>
              <input type="radio" name="model" checked={choice === CUSTOM} onChange={() => setChoice(CUSTOM)} />
              <div className="grow">
                <div className="choice-title">
                  Other MLX model
                  {choice === CUSTOM && customDownloaded !== null && (
                    <span className={`tag ${customDownloaded ? "ok" : ""}`}>
                      {customDownloaded ? "downloaded" : "not downloaded"}
                    </span>
                  )}
                </div>
                <input
                  className="text-input"
                  placeholder="mlx-community/…"
                  value={customId}
                  spellCheck={false}
                  onFocus={() => setChoice(CUSTOM)}
                  onChange={(e) => setCustomId(e.target.value)}
                />
                <div className="choice-note">A Hugging Face id. Tool calling works best with Qwen models.</div>
              </div>
            </label>
          </div>
        </section>

        <section>
          <h3>Reasoning</h3>
          <div className="segmented">
            {EFFORTS.map((e) => (
              <button
                key={e.value}
                className={draft.effort === e.value || (e.value === "medium" && draft.effort === "low") ? "on" : ""}
                onClick={() => setDraft({ ...draft, effort: e.value })}
              >
                {e.label}
              </button>
            ))}
          </div>
          <p className="settings-help">{EFFORTS.find((e) => e.value === (draft.effort === "high" ? "high" : "medium"))?.note}</p>
        </section>

        <section>
          <h3>Default permission mode</h3>
          <div className="segmented">
            {MODES.map((m) => (
              <button key={m.value} className={draft.mode === m.value ? "on" : ""} onClick={() => setDraft({ ...draft, mode: m.value })}>
                {m.label}
              </button>
            ))}
          </div>
          <p className="settings-help">
            {MODES.find((m) => m.value === draft.mode)?.note} You can still switch for one session in the status bar.
          </p>
        </section>

        {needsDownload && changed && (
          <div className="settings-warning">
            This model is not downloaded yet. Saving starts the download{preset ? ` (${preset.size})` : ""} into{" "}
            <code>{info.modelsDir}</code>.
          </div>
        )}
        {error && <div className="settings-error">{error}</div>}

        <footer className="modal-foot">
          <span className="settings-help">
            {busy ? "Wait for the current task to finish before saving." : "Saving restarts the agent. Your conversation is kept."}
          </span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!changed || !model || saving || busy} onClick={save}>
            {saving ? "Restarting…" : "Save and restart"}
          </button>
        </footer>
      </div>
    </div>
  );
}
