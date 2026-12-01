// Connection to the backend plus all UI state, driven by a reducer over server messages.

import { useCallback, useEffect, useReducer, useRef } from "react";
import type {
  AgentEvent,
  AppSettings,
  BackendProblem,
  ClientMessage,
  DownloadProgress,
  FileEntry,
  MemoryFile,
  Mode,
  PermissionRequest,
  ServerMessage,
  ServerState,
  SessionMeta,
  TranscriptTool,
} from "./protocol";

export type Item =
  | { kind: "message"; role: "user" | "assistant"; text: string; streaming?: boolean }
  | (TranscriptTool & { running?: boolean })
  | { kind: "progress"; text: string }
  | { kind: "notice"; level: "info" | "warning" | "error"; message: string }
  | { kind: "compacted"; tokensBefore: number; summary: string };

export type Connection = "starting" | "connecting" | "connected" | BackendProblem;

// The oldest engine protocol this app works with (dragonfish/server/protocol.py). An older
// engine gets the "update the engine" screen; a newer one is fine.
export const MIN_PROTOCOL = 2;

/** A download being shown on the progress screen, with when it started (for the ETA). */
export interface Download extends DownloadProgress {
  startedAt: number;
  startedDone: number; // bytes already there when this run started (a resumed download)
}

export interface UIState {
  connection: Connection;
  connectionError: string | null;
  server: Omit<ServerState, "transcript" | "type"> | null;
  items: Item[];
  busy: boolean;
  status: string;
  turnStarted: number | null;
  approvals: PermissionRequest[];
  sessions: SessionMeta[];
  files: FileEntry[];
  openFile: { path: string; content: string } | null;
  memory: { project: MemoryFile; user: MemoryFile } | null;
  contextTokens: number;
  costUsd: number;
  toast: string | null;
  backendStatus: string | null;
  download: Download | null;
  updateVersion: string | null; // a downloaded app update, ready on restart
}

const initial: UIState = {
  connection: "starting",
  connectionError: null,
  server: null,
  items: [],
  busy: false,
  status: "",
  turnStarted: null,
  approvals: [],
  sessions: [],
  files: [],
  openFile: null,
  memory: null,
  contextTokens: 0,
  costUsd: 0,
  toast: null,
  backendStatus: null,
  download: null,
  updateVersion: null,
};

type Action =
  | { type: "server"; message: ServerMessage }
  | { type: "connection"; connection: Connection; error?: string | null }
  | { type: "user_message"; text: string }
  | { type: "answered"; id: string }
  | { type: "close_file" }
  | { type: "dismiss_toast" }
  | { type: "backend_status"; message: string }
  | { type: "backend_download"; progress: DownloadProgress }
  | { type: "update_ready"; version: string };

function upsertTool(items: Item[], id: string, patch: Partial<TranscriptTool & { running: boolean }>): Item[] {
  const index = items.findIndex((i) => i.kind === "tool" && i.id === id);
  if (index === -1) {
    const fresh = {
      kind: "tool",
      id,
      name: "",
      input: {},
      output: null,
      is_error: false,
      running: true,
      ...patch,
    } as Item;
    return [...items, fresh];
  }
  const next = items.slice();
  next[index] = { ...(next[index] as TranscriptTool), ...patch } as Item;
  return next;
}

function endStreaming(items: Item[]): Item[] {
  const last = items[items.length - 1];
  if (last?.kind === "message" && last.streaming) {
    return [...items.slice(0, -1), { ...last, streaming: false }];
  }
  return items;
}

function applyEvent(state: UIState, event: AgentEvent): UIState {
  const items = state.items;
  const last = items[items.length - 1];
  switch (event.kind) {
    case "text_delta":
      if (last?.kind === "message" && last.role === "assistant" && last.streaming) {
        return {
          ...state,
          status: "writing",
          items: [...items.slice(0, -1), { ...last, text: last.text + event.text }],
        };
      }
      return {
        ...state,
        status: "writing",
        items: [...items, { kind: "message", role: "assistant", text: event.text, streaming: true }],
      };
    case "thinking_started":
      return { ...state, status: "thinking" };
    case "progress_delta":
      if (last?.kind === "progress") {
        return { ...state, items: [...items.slice(0, -1), { ...last, text: last.text + event.text }] };
      }
      return { ...state, items: [...endStreaming(items), { kind: "progress", text: event.text }] };
    case "tool_call_started":
      return {
        ...state,
        status: `preparing ${event.name}`,
        items: upsertTool(endStreaming(items), event.id, { name: event.name, running: true }),
      };
    case "tool_call_ready":
      return {
        ...state,
        status: `running ${event.name}`,
        items: upsertTool(endStreaming(items), event.id, {
          name: event.name,
          input: event.input,
          running: true,
        }),
      };
    case "tool_result":
      return {
        ...state,
        status: "thinking",
        items: upsertTool(items, event.id, {
          name: event.name,
          output: event.output,
          is_error: event.is_error,
          display: event.display,
          running: false,
        }),
      };
    case "turn_usage": {
      const u = event.usage;
      return {
        ...state,
        contextTokens: u.input_tokens + u.cache_read_tokens + u.cache_write_tokens + u.output_tokens,
        costUsd: state.costUsd + u.cost_usd,
      };
    }
    case "agent_notice":
      return {
        ...state,
        items: [...endStreaming(items), { kind: "notice", level: event.level, message: event.message }],
      };
    case "compacted":
      return {
        ...state,
        contextTokens: Math.round(event.summary.length / 4),
        items: [
          ...endStreaming(items),
          { kind: "compacted", tokensBefore: event.tokens_before, summary: event.summary },
        ],
      };
    case "turn_finished":
      return {
        ...state,
        busy: false,
        status: "",
        turnStarted: null,
        approvals: [],
        items: endStreaming(items).map((i) => (i.kind === "tool" && i.running ? { ...i, running: false } : i)),
      };
  }
}

function reducer(state: UIState, action: Action): UIState {
  switch (action.type) {
    case "connection":
      return {
        ...state,
        connection: action.connection,
        connectionError: action.error ?? null,
        backendStatus: action.connection === "connected" ? null : state.backendStatus,
        download: action.connection === "connected" || action.connection === "starting" ? null : state.download,
      };
    case "user_message":
      return {
        ...state,
        busy: true,
        status: "thinking",
        turnStarted: Date.now(),
        items: [...state.items, { kind: "message", role: "user", text: action.text }],
      };
    case "answered":
      return { ...state, approvals: state.approvals.filter((a) => a.id !== action.id) };
    case "close_file":
      return { ...state, openFile: null };
    case "dismiss_toast":
      return { ...state, toast: null };
    case "backend_status":
      return { ...state, backendStatus: action.message };
    case "backend_download": {
      const p = action.progress;
      const same = state.download && state.download.name === p.name && state.download.unit === p.unit;
      const download: Download = same
        ? { ...state.download!, ...p }
        : { ...p, startedAt: Date.now(), startedDone: p.done };
      return { ...state, download };
    }
    case "update_ready":
      return { ...state, updateVersion: action.version };
    case "server": {
      const m = action.message;
      switch (m.type) {
        case "state": {
          const { transcript, type: _type, ...server } = m;
          if ((m.protocol ?? 1) < MIN_PROTOCOL) {
            return {
              ...state,
              connection: "too-old",
              connectionError: `This DragonFish engine (${m.version ?? "an older version"}) is too old for this app.`,
            };
          }
          return {
            ...state,
            server,
            busy: m.busy,
            contextTokens: m.context_tokens,
            items: transcript.map((t) => ({ ...t })) as Item[],
          };
        }
        case "event":
          return applyEvent(state, m.event);
        case "permission_request":
          return { ...state, status: `waiting for approval`, approvals: [...state.approvals, m] };
        case "sessions":
          return { ...state, sessions: m.sessions };
        case "file_tree":
          return { ...state, files: m.entries };
        case "file_content":
          return { ...state, openFile: { path: m.path, content: m.content } };
        case "memory":
          return { ...state, memory: { project: m.project, user: m.user } };
        case "error":
          return { ...state, toast: m.message };
      }
    }
  }
  return state;
}

export function useBackend() {
  const [state, dispatch] = useReducer(reducer, initial);
  const socket = useRef<WebSocket | null>(null);

  const send = useCallback((message: ClientMessage) => {
    const ws = socket.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }, []);

  // Each connect() takes a number; an attempt that is no longer the latest drops its result.
  // Without this, two reconnects at once (e.g. Locate plus the restart event) both open a
  // socket and every message arrives twice, and a cancelled download's "engine stopped"
  // error replaces the "Download cancelled" message.
  const attempt = useRef(0);

  const connect = useCallback(async () => {
    const mine = ++attempt.current;
    const previous = socket.current;
    socket.current = null; // closing it is expected, not "lost connection"
    previous?.close();
    dispatch({ type: "connection", connection: "connecting" });
    const bridge = window.dragonfish;
    if (!bridge) {
      dispatch({ type: "connection", connection: "error", error: "Open this page inside the DragonFish app." });
      return;
    }
    const info = await bridge.getBackend();
    if (mine !== attempt.current) return; // superseded or cancelled meanwhile
    if (info.error) {
      dispatch({ type: "connection", connection: info.kind ?? "error", error: info.error });
      return;
    }
    const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token ?? "")}`);
    socket.current = ws;
    ws.onopen = () => {
      dispatch({ type: "connection", connection: "connected" });
      ws.send(JSON.stringify({ type: "hello" }));
      ws.send(JSON.stringify({ type: "list_files" }));
    };
    ws.onmessage = (e) => {
      if (socket.current !== ws) return; // a socket that has been replaced
      dispatch({ type: "server", message: JSON.parse(e.data) as ServerMessage });
    };
    ws.onclose = () => {
      if (socket.current === ws) {
        dispatch({ type: "connection", connection: "error", error: "Lost connection to the backend." });
      }
    };
  }, []);

  useEffect(() => {
    connect();
    window.dragonfish?.onBackendExit((message, kind) =>
      dispatch({ type: "connection", connection: kind ?? "error", error: message }),
    );
    window.dragonfish?.onBackendRestarted(() => {
      dispatch({ type: "connection", connection: "starting" });
      connect();
    });
    window.dragonfish?.onBackendStatus((message) => dispatch({ type: "backend_status", message }));
    window.dragonfish?.onBackendDownload((progress) => dispatch({ type: "backend_download", progress }));
    window.dragonfish?.onUpdateReady((version) => dispatch({ type: "update_ready", version }));
    return () => socket.current?.close();
  }, [connect]);

  const actions = {
    sendMessage(text: string) {
      dispatch({ type: "user_message", text });
      send({ type: "send_message", text });
    },
    cancel: () => send({ type: "cancel" }),
    answer(id: string, answer: "yes" | "no" | "always") {
      dispatch({ type: "answered", id });
      send({ type: "permission_answer", id, answer });
    },
    newSession: () => send({ type: "new_session" }),
    resume: (id: string) => send({ type: "resume_session", id }),
    deleteSession: (id: string) => send({ type: "delete_session", id }),
    refreshFiles: () => send({ type: "list_files" }),
    openFile: (path: string) => send({ type: "read_file", path }),
    closeFile: () => dispatch({ type: "close_file" }),
    loadMemory: () => send({ type: "get_memory" }),
    saveMemory: (scope: "project" | "user", content: string) => send({ type: "set_memory", scope, content }),
    setMode: (mode: Mode) => send({ type: "set_mode", mode }),
    compact() {
      dispatch({ type: "user_message", text: "/compact" });
      send({ type: "compact" });
    },
    dismissToast: () => dispatch({ type: "dismiss_toast" }),
    async chooseWorkspace() {
      const old = socket.current;
      socket.current = null; // the old backend is about to stop; don't report that as an error
      old?.close();
      const result = await window.dragonfish?.chooseWorkspace();
      if (result?.ok) {
        dispatch({ type: "connection", connection: "starting" });
        connect();
      }
    },
    reconnect: connect,
    /** Start the engine again (after installing or updating it, or switching to the GPU). */
    async restartEngine() {
      const old = socket.current;
      socket.current = null; // the old backend is about to stop; don't report that as an error
      old?.close();
      dispatch({ type: "connection", connection: "starting" });
      await window.dragonfish?.restartBackend();
      connect();
    },
    async locateCli() {
      // On success the main process restarts the backend and sends backend:restarted, whose
      // handler reconnects. Connecting here as well would open a second socket.
      await window.dragonfish?.locateCli();
    },
    /** Cancel a model download: stop the engine. The partial file is kept and resumed later. */
    async cancelDownload() {
      attempt.current++; // the pending connect will see the engine stop: ignore its error
      await window.dragonfish?.stopBackend();
      dispatch({
        type: "connection",
        connection: "error",
        error: "Download cancelled. It carries on where it stopped the next time the engine starts (Try again).",
      });
    },
    async saveSettings(settings: AppSettings): Promise<string | null> {
      const old = socket.current;
      socket.current = null; // the backend restarts with the new settings
      const result = await window.dragonfish?.saveSettings(settings, state.server?.session.id ?? null);
      if (!result?.ok) {
        socket.current = old;
        return result?.error ?? "Could not save the settings.";
      }
      old?.close();
      return null;
    },
  };

  // Used by the automated screenshot check (DRAGONFISH_SMOKE) to type a message.
  window.__dragonfishSend = actions.sendMessage;
  window.__dragonfishReady = state.connection === "connected" && state.server !== null;

  return { state, actions };
}
