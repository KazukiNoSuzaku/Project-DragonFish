import { useEffect } from "react";
import type { PermissionRequest } from "../protocol";
import { Diff } from "./Diff";
import { summarize } from "./ToolCard";

interface Props {
  request: PermissionRequest;
  onAnswer: (answer: "yes" | "no" | "always") => void;
}

export function ApprovalCard({ request, onAnswer }: Props) {
  // Keyboard: Y = allow, A = always, N or Esc = deny (when not typing in the message box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      const key = e.key.toLowerCase();
      if (key === "y") onAnswer("yes");
      else if (key === "a") onAnswer("always");
      else if (key === "n" || key === "escape") onAnswer("no");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onAnswer]);

  const command = typeof request.input.command === "string" ? request.input.command : null;
  return (
    <div className="approval">
      <div className="approval-head">
        <span className="approval-badge">Approval needed</span>
        <span className="tool-name">{request.name}</span>
        <span className="tool-args">{summarize(request.input)}</span>
      </div>
      <div className="approval-reason">{request.reason}</div>
      {request.preview ? (
        <Diff diff={request.preview} maxLines={40} />
      ) : command ? (
        <pre className="approval-command">$ {command}</pre>
      ) : (
        <pre className="approval-command">{JSON.stringify(request.input, null, 2)}</pre>
      )}
      <div className="approval-actions">
        <button className="btn primary" onClick={() => onAnswer("yes")}>
          Allow <kbd>Y</kbd>
        </button>
        <button className="btn" onClick={() => onAnswer("always")}>
          Always allow {request.name} <kbd>A</kbd>
        </button>
        <button className="btn danger" onClick={() => onAnswer("no")}>
          Deny <kbd>N</kbd>
        </button>
      </div>
    </div>
  );
}
