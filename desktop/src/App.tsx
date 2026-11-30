import { useEffect, useRef, useState } from "react";
import { Chat } from "./components/Chat";
import { Composer } from "./components/Composer";
import { DownloadScreen } from "./components/DownloadScreen";
import { Logo } from "./components/Logo";
import { RightPanel } from "./components/RightPanel";
import { Settings } from "./components/Settings";
import { SetupScreen } from "./components/SetupScreen";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { IS_MAC } from "./platform";
import type { AppInfo } from "./protocol";
import { useThemeSync } from "./theme";
import { useBackend } from "./useBackend";

const FILE_CHANGING_TOOLS = new Set(["write_file", "edit_file", "bash"]);

export function App() {
  const { state, actions } = useBackend();
  useThemeSync();
  const [draft, setDraft] = useState("");
  const [panelOpen, setPanelOpen] = useState(true);
  const [tab, setTab] = useState<"files" | "memory">("files");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    window.dragonfish?.onOpenSettings(() => setSettingsOpen(true));
    window.dragonfish?.getAppInfo().then((info) => {
      setAppInfo(info);
      setDismissed(info.dismissedTips);
    });
  }, []);

  const dismissTip = (tip: string) => {
    setDismissed([...dismissed, tip]);
    window.dragonfish?.dismissTip(tip);
  };

  const settings = settingsOpen && (
    <Settings
      busy={state.busy}
      machine={state.server?.machine ?? null}
      model={state.server?.model ?? null}
      appInfo={appInfo}
      onClose={() => setSettingsOpen(false)}
      onSave={actions.saveSettings}
      onRestartEngine={() => {
        setSettingsOpen(false);
        actions.restartEngine();
      }}
    />
  );

  // Refresh the file tree after the agent changes files.
  const seenResults = useRef(0);
  useEffect(() => {
    const done = state.items.filter((i) => i.kind === "tool" && i.output !== null && FILE_CHANGING_TOOLS.has(i.name)).length;
    if (done > seenResults.current) actions.refreshFiles();
    seenResults.current = done;
  }, [state.items]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state.toast) {
      const id = setTimeout(actions.dismissToast, 5000);
      return () => clearTimeout(id);
    }
  }, [state.toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (text: string) => {
    if (text === "/compact") return actions.compact();
    if (text === "/new" || text === "/clear") return actions.newSession();
    if (text.startsWith("/init")) {
      return actions.sendMessage(
        "Create a DRAGONFISH.md file in the workspace root that will help you work on this project in future sessions. " +
          "First explore the project (list the files, read the README and the main config files). Then write DRAGONFISH.md " +
          "with these sections, under 60 lines in total: ## Overview, ## Commands (install, run, test, lint), ## Structure, " +
          "## Conventions. Only include facts you verified. If DRAGONFISH.md already exists, improve it instead.",
      );
    }
    actions.sendMessage(text);
  };

  if (state.connection !== "connected" || !state.server) {
    const loading = state.connection === "starting" || state.connection === "connecting";
    const c = state.connection;
    let body;
    if (c === "missing-cli" || c === "too-old") {
      body = (
        <SetupScreen
          kind={c}
          appInfo={appInfo}
          details={state.connectionError}
          onCheckAgain={actions.restartEngine}
          onLocate={actions.locateCli}
        />
      );
    } else if (loading && state.download) {
      body = <DownloadScreen download={state.download} status={state.backendStatus} onCancel={actions.cancelDownload} />;
    }
    body ??= (
      <>
        <Logo size={160} swimming={loading} />
        <div className="splash-title">DragonFish</div>
        {c === "no-workspace" ? (
          <>
            <p>Open a project folder to start. DragonFish can only read and change files inside it.</p>
            <button className="btn primary" onClick={actions.chooseWorkspace}>
              Open folder…
            </button>
          </>
        ) : c === "error" ? (
          <>
            <pre className="splash-error">{state.connectionError}</pre>
            <div className="splash-actions">
              <button className="btn primary" onClick={actions.restartEngine}>Try again</button>
              <button className="btn" onClick={() => setSettingsOpen(true)}>Settings…</button>
              <button className="btn" onClick={actions.chooseWorkspace}>Open another folder…</button>
              <CopyButton text={state.connectionError ?? ""} label="Copy details" />
            </div>
          </>
        ) : (
          <p className="splash-loading">{state.backendStatus ?? "Starting the agent…"}</p>
        )}
      </>
    );
    return (
      <Frame>
        {/* On a Mac the splash is where you drag the window (no title bar); on Windows the
            title bar is, so the splash stays an ordinary area whose text can be selected. */}
        <div className={`splash ${IS_MAC ? "drag" : ""}`}>
          {body}
          {settings}
        </div>
      </Frame>
    );
  }

  const s = state.server;
  const title = state.sessions.find((x) => x.id === s.session.id)?.title || s.session.title || "New conversation";
  // Windows without Git Bash: the agent uses PowerShell; suggest Git once (small models write
  // better bash). Dismissed for good with "Don't show again".
  const gitTip =
    s.machine?.os === "windows" && s.machine.shell.name === "powershell" && !dismissed.includes("git-bash");
  return (
    <Frame title={title}>
      <div className={`app ${panelOpen ? "with-panel" : ""}`}>
        <Sidebar
          sessions={state.sessions}
          currentId={s.session.id}
          workspace={s.workspace}
          busy={state.busy}
          onNew={actions.newSession}
          onResume={actions.resume}
          onDelete={actions.deleteSession}
          onChooseWorkspace={actions.chooseWorkspace}
          onSettings={() => setSettingsOpen(true)}
        />
        <main className="main">
          <header className="main-head drag">
            <div className="main-title">{title}</div>
          </header>
          {gitTip && (
            <div className="banner">
              <span>
                DragonFish is running commands with PowerShell. Installing{" "}
                <a href="https://git-scm.com/download/win" target="_blank" rel="noreferrer">
                  Git for Windows
                </a>{" "}
                adds Git Bash, which local models use more reliably. Restart the engine after installing it.
              </span>
              <button className="btn small" onClick={() => dismissTip("git-bash")}>
                Don't show again
              </button>
            </div>
          )}
          {state.updateVersion && (
            <div className="banner">
              <span>DragonFish {state.updateVersion} is ready to install.</span>
              <button className="btn small primary" onClick={() => window.dragonfish?.installUpdate()}>
                Restart to update
              </button>
            </div>
          )}
          <Chat
            items={state.items}
            approvals={state.approvals}
            busy={state.busy}
            status={state.status}
            turnStarted={state.turnStarted}
            onAnswer={actions.answer}
            onOpenFile={(p) => {
              setPanelOpen(true);
              setTab("files");
              actions.openFile(p);
            }}
            onSuggestion={(text) => setDraft(text.startsWith("/init") ? "/init" : text)}
          />
          <Composer
            busy={state.busy}
            mode={s.mode}
            disabled={false}
            draft={draft}
            setDraft={setDraft}
            onSend={send}
            onCancel={actions.cancel}
          />
        </main>
        {panelOpen && (
          <RightPanel
            tab={tab}
            setTab={setTab}
            files={state.files}
            openFile={state.openFile}
            memory={state.memory}
            onOpenFile={actions.openFile}
            onCloseFile={actions.closeFile}
            onRefreshFiles={actions.refreshFiles}
            onLoadMemory={actions.loadMemory}
            onSaveMemory={actions.saveMemory}
          />
        )}
        <StatusBar
          model={s.model}
          mode={s.mode}
          provider={s.provider}
          contextTokens={state.contextTokens}
          contextLimit={s.context_limit}
          costUsd={state.costUsd}
          panelOpen={panelOpen}
          onMode={actions.setMode}
          onTogglePanel={() => setPanelOpen(!panelOpen)}
          onSettings={() => setSettingsOpen(true)}
        />
        {settings}
        {state.toast && (
          <div className="toast" onClick={actions.dismissToast}>
            {state.toast}
          </div>
        )}
      </div>
    </Frame>
  );
}

/** Copies `text` (e.g. an error, to paste into a search or a bug report). */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn"
      disabled={!text}
      onClick={async () => {
        await window.dragonfish?.copyText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

/** The window: the Windows title bar (nothing on macOS) above the page. */
function Frame({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="window">
      <TitleBar title={title} />
      <div className="window-body">{children}</div>
    </div>
  );
}
