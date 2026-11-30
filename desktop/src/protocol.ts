// Messages exchanged with the DragonFish backend (see dragonfish/server/protocol.py).

export type Mode = "ask" | "auto-edit" | "yolo";

export interface SessionMeta {
  id: string;
  title: string;
  workspace: string;
  model: string;
  created: string;
  updated: string;
  message_count: number;
}

export interface TranscriptMessage {
  kind: "message";
  role: "user" | "assistant";
  text: string;
}

export interface TranscriptTool {
  kind: "tool";
  id: string;
  name: string;
  input: Record<string, unknown>;
  output: string | null;
  is_error: boolean;
  display?: { kind: string; diff?: string; [key: string]: unknown } | null;
}

export interface ServerState {
  type: "state";
  model: string;
  provider: string;
  effort: string;
  mode: Mode;
  workspace: string;
  context_limit: number;
  context_tokens: number;
  busy: boolean;
  session: SessionMeta;
  transcript: (TranscriptMessage | TranscriptTool)[];
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
}

export type AgentEvent =
  | { kind: "text_delta"; text: string }
  | { kind: "thinking_started" }
  | { kind: "progress_delta"; text: string }
  | { kind: "tool_call_started"; id: string; name: string }
  | { kind: "tool_call_ready"; id: string; name: string; input: Record<string, unknown> }
  | {
      kind: "tool_result";
      id: string;
      name: string;
      output: string;
      is_error: boolean;
      display: TranscriptTool["display"];
    }
  | { kind: "turn_usage"; usage: Usage }
  | { kind: "agent_notice"; level: "info" | "warning" | "error"; message: string }
  | { kind: "compacted"; tokens_before: number; summary: string }
  | { kind: "turn_finished"; stop_reason: string };

export interface PermissionRequest {
  type: "permission_request";
  id: string;
  tool_use_id: string;
  name: string;
  input: Record<string, unknown>;
  reason: string;
  preview: string | null;
}

export interface FileEntry {
  path: string;
  dir: boolean;
}

export interface MemoryFile {
  path: string;
  content: string;
}

export type ServerMessage =
  | ServerState
  | { type: "event"; event: AgentEvent }
  | PermissionRequest
  | { type: "sessions"; current: string; sessions: SessionMeta[] }
  | { type: "file_tree"; root: string; entries: FileEntry[] }
  | { type: "file_content"; path: string; content: string }
  | { type: "memory"; project: MemoryFile; user: MemoryFile }
  | { type: "error"; message: string };

export type ClientMessage =
  | { type: "hello" }
  | { type: "send_message"; text: string }
  | { type: "cancel" }
  | { type: "permission_answer"; id: string; answer: "yes" | "no" | "always" }
  | { type: "new_session" }
  | { type: "resume_session"; id: string }
  | { type: "list_sessions" }
  | { type: "delete_session"; id: string }
  | { type: "list_files" }
  | { type: "read_file"; path: string }
  | { type: "get_memory" }
  | { type: "set_memory"; scope: "project" | "user"; content: string }
  | { type: "set_mode"; mode: Mode }
  | { type: "compact" };

export interface BackendInfo {
  port?: number;
  token?: string;
  workspace?: string;
  error?: string;
}

export interface AppSettings {
  model: string;
  effort: "low" | "medium" | "high";
  mode: Mode;
}

export interface ModelPreset {
  id: string;
  label: string;
  size: string;
  note: string;
  downloaded: boolean;
}

export type Appearance = "system" | "sumi" | "pearl" | "crimson" | "silver" | "storm" | "abyss";

export interface SettingsInfo {
  settings: AppSettings;
  appearance: Appearance;
  defaults: AppSettings;
  presets: ModelPreset[];
  modelsDir: string;
  overridden: boolean;
}

declare global {
  interface Window {
    dragonfish?: {
      getBackend: () => Promise<BackendInfo>;
      chooseWorkspace: () => Promise<{ ok: boolean }>;
      restartBackend: () => Promise<{ ok: boolean }>;
      onBackendExit: (callback: (message: string) => void) => void;
      onBackendRestarted: (callback: () => void) => void;
      onBackendStatus: (callback: (message: string) => void) => void;
      getSettings: () => Promise<SettingsInfo>;
      setAppearance: (appearance: Appearance) => Promise<{ ok: boolean }>;
      isDownloaded: (modelId: string) => Promise<boolean>;
      saveSettings: (settings: AppSettings, sessionId: string | null) => Promise<{ ok: boolean; error?: string }>;
      onOpenSettings: (callback: () => void) => void;
    };
    __dragonfishSend?: (text: string) => void;
    __dragonfishReady?: boolean;
  }
}
