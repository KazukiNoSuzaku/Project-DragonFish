import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { THIS_COMPUTER } from "../platform";
import type { PermissionRequest, TranscriptTool } from "../protocol";
import type { Item } from "../useBackend";
import { ApprovalCard } from "./ApprovalCard";
import { Logo } from "./Logo";
import { ToolCard } from "./ToolCard";

interface Props {
  items: Item[];
  approvals: PermissionRequest[];
  busy: boolean;
  status: string;
  turnStarted: number | null;
  onAnswer: (id: string, answer: "yes" | "no" | "always") => void;
  onOpenFile: (path: string) => void;
  onSuggestion: (text: string) => void;
}

const SUGGESTIONS = [
  "Build a Python calculator with a Tkinter GUI and pytest tests.",
  "Explore this project and explain how it is structured.",
  "Find and fix the failing tests.",
  "/init — write a DRAGONFISH.md memory file for this project",
];

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return <>{Math.floor((Date.now() - since) / 1000)}s</>;
}

export function Chat(props: Props) {
  const { items, approvals, busy } = props;
  const bottom = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Follow new output, unless the user has scrolled up to read.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (nearBottom) bottom.current?.scrollIntoView({ block: "end" });
  }, [items, approvals, busy]);

  return (
    <div className="chat" ref={scroller}>
      <div className="chat-inner">
        {items.length === 0 && !busy && (
          <div className="welcome">
            <Logo size={120} />
            <h1>What should we build?</h1>
            <p>DragonFish plans, writes the code, runs it, and fixes what fails — on {THIS_COMPUTER}.</p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="suggestion" onClick={() => props.onSuggestion(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {items.map((item, i) => {
          switch (item.kind) {
            case "message":
              return item.role === "user" ? (
                <div key={i} className="msg user">
                  <div className="bubble">{item.text}</div>
                </div>
              ) : (
                <div key={i} className="msg assistant">
                  <div className="avatar">
                    <Logo size={26} decor={false} />
                  </div>
                  <div className={`markdown ${item.streaming ? "streaming" : ""}`}>
                    <Markdown remarkPlugins={[remarkGfm]}>{item.text}</Markdown>
                  </div>
                </div>
              );
            case "tool":
              return <ToolCard key={item.id} tool={item as TranscriptTool} onOpenFile={props.onOpenFile} />;
            case "progress":
              return (
                <div key={i} className="progress-note">
                  <span className="dot">∙</span> {item.text.trim()}
                </div>
              );
            case "notice":
              return (
                <div key={i} className={`notice ${item.level}`}>
                  {item.message}
                </div>
              );
            case "compacted":
              return (
                <details key={i} className="compacted">
                  <summary>
                    Earlier conversation summarized ({Math.round(item.tokensBefore / 1000)}k tokens) — click to read the summary
                  </summary>
                  <div className="markdown">
                    <Markdown remarkPlugins={[remarkGfm]}>{item.summary}</Markdown>
                  </div>
                </details>
              );
          }
        })}

        {approvals.map((a) => (
          <ApprovalCard key={a.id} request={a} onAnswer={(answer) => props.onAnswer(a.id, answer)} />
        ))}

        {busy && approvals.length === 0 && (
          <div className="working">
            <Logo size={26} decor={false} swimming />
            <span className="working-verb">Swimming…</span>
            <span className="working-detail">
              {props.turnStarted && <Elapsed since={props.turnStarted} />}
              {props.status && ` · ${props.status}`}
            </span>
          </div>
        )}
        <div ref={bottom} />
      </div>
    </div>
  );
}
