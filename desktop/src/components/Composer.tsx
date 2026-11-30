import type { Mode } from "../protocol";
import { useEffect, useRef, useState } from "react";

const MODE_HINT: Record<Mode, string> = {
  ask: "DragonFish asks before changing files or running commands.",
  "auto-edit": "DragonFish changes files freely and asks before running commands.",
  yolo: "DragonFish changes files and runs commands without asking.",
};

interface Props {
  busy: boolean;
  mode: Mode;
  disabled: boolean;
  draft: string;
  setDraft: (text: string) => void;
  onSend: (text: string) => void;
  onCancel: () => void;
}

export function Composer({ busy, mode, disabled, draft, setDraft, onSend, onCancel }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [composing, setComposing] = useState(false);

  // Grow with the text, up to a limit.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [draft]);

  useEffect(() => {
    if (!busy) ref.current?.focus();
  }, [busy]);

  const submit = () => {
    const text = draft.trim();
    if (!text || busy || disabled) return;
    onSend(text);
    setDraft("");
  };

  return (
    <div className="composer">
      <div className="composer-box">
        <textarea
          ref={ref}
          value={draft}
          rows={1}
          placeholder={disabled ? "Connecting…" : "Describe a task…  (Enter to send, Shift+Enter for a new line)"}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !composing) {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape" && busy) onCancel();
          }}
        />
        {busy ? (
          <button className="send stop" onClick={onCancel} title="Stop (Esc)">
            ■
          </button>
        ) : (
          <button className="send" onClick={submit} disabled={!draft.trim() || disabled} title="Send (Enter)">
            ↑
          </button>
        )}
      </div>
      <div className="composer-hint">
        Type <code>/compact</code> to summarize, <code>/new</code> for a new chat. {MODE_HINT[mode]}
      </div>
    </div>
  );
}
