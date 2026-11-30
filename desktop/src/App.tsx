import { useEffect, useRef, useState } from "react";
import { Chat } from "./components/Chat";
import { Composer } from "./components/Composer";
import { Logo } from "./components/Logo";
import { RightPanel } from "./components/RightPanel";
import { Settings } from "./components/Settings";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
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

  useEffect(() => {
    window.dragonfish?.onOpenSettings(() => setSettingsOpen(true));
  }, []);

  const settings = settingsOpen && (
    <Settings busy={state.busy} onClose={() => setSettingsOpen(false)} onSave={actions.saveSettings} />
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
    return (
      <div className="splash drag">
        <Logo size={160} swimming={state.connection === "starting" || state.connection === "connecting"} />
        <div className="splash-title">DragonFish</div>
        {state.connection === "no-workspace" ? (
          <>
            <p>Open a project folder to start. DragonFish can only read and change files inside it.</p>
            <button className="btn primary" onClick={actions.chooseWorkspace}>
              Open folder…
            </button>
          </>
        ) : state.connection === "error" ? (
          <>
            <pre className="splash-error">{state.connectionError}</pre>
            <div className="splash-actions">
              <button className="btn primary" onClick={actions.reconnect}>Try again</button>
              <button className="btn" onClick={() => setSettingsOpen(true)}>Settings…</button>
              <button className="btn" onClick={actions.chooseWorkspace}>Open another folder…</button>
            </div>
          </>
        ) : (
          <p className="splash-loading">
            {state.backendStatus ?? "Starting the agent…"}
          </p>
        )}
        {settings}
      </div>
    );
  }

  const s = state.server;
  return (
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
          <div className="main-title">
            {state.sessions.find((x) => x.id === s.session.id)?.title || s.session.title || "New conversation"}
          </div>
        </header>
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
  );
}
