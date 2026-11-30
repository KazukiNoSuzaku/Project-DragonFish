// Shown when the DragonFish engine (the `dragonfish` command) is missing or too old for this
// app. The app does not install anything itself: it shows the exact commands to run, with
// Copy buttons, and checks again when asked.

import { useState } from "react";
import type { AppInfo, SetupStep } from "../protocol";
import { IS_WINDOWS } from "../platform";

interface Props {
  kind: "missing-cli" | "too-old";
  appInfo: AppInfo | null;
  details: string | null;
  onCheckAgain: () => void;
  onLocate: () => void;
}

function Step({ step, index }: { step: SetupStep; index: number }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await window.dragonfish?.copyText(step.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <li className="setup-step">
      <div className="setup-step-label">
        <span className="setup-step-number">{index + 1}</span> {step.label}
      </div>
      <div className="setup-command">
        <code>{step.command}</code>
        <button className="btn small" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </li>
  );
}

export function SetupScreen({ kind, appInfo, details, onCheckAgain, onLocate }: Props) {
  const missing = kind === "missing-cli";
  const steps = (missing ? appInfo?.installSteps : appInfo?.updateSteps) ?? [];
  const terminal = IS_WINDOWS ? "PowerShell" : "a terminal";
  return (
    <div className="setup">
      <h2>{missing ? "Install the DragonFish engine" : "Update the DragonFish engine"}</h2>
      <p>
        {missing
          ? "The app runs DragonFish's engine, a command-line tool installed separately. It is not on this computer yet."
          : "The DragonFish engine on this computer is older than this app. Update it to continue."}{" "}
        Run these commands in {terminal}, then click <b>Check again</b>.
      </p>
      <ol className="setup-steps">
        {steps.map((step, i) => (
          <Step key={step.command} step={step} index={i} />
        ))}
      </ol>
      <div className="splash-actions">
        <button className="btn primary" onClick={onCheckAgain}>
          Check again
        </button>
        {missing && (
          <button className="btn" onClick={onLocate}>
            Locate {IS_WINDOWS ? "dragonfish.exe" : "dragonfish"}…
          </button>
        )}
      </div>
      {details && (
        <details className="setup-details">
          <summary>Details</summary>
          <pre>{details}</pre>
          {appInfo && <p>Looked for: {appInfo.cliPath}</p>}
        </details>
      )}
    </div>
  );
}
