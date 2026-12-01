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

/** About the machine the engine runs on (protocol 2+). */
export interface MachineInfo {
  os: string;
  model_reason: string | null; // e.g. "picked for 16 GB of RAM"
  models_dir: string;
  gpu: {
    name: string | null;
    vram_gb: number | null;
    offload: boolean; // the installed engine can use a GPU
    in_use: boolean; // the model runs on the GPU now
    cuda_hint: boolean; // NVIDIA GPU present, CPU-only engine installed
  };
  shell: { name: string | null; label: string | null };
}

export interface ServerState {
  type: "state";
  version?: string; // missing from engines older than protocol 2
  protocol?: number;
  machine?: MachineInfo;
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

/** Why the backend is not running: decides which screen the app shows. */
export type BackendProblem = "no-workspace" | "missing-cli" | "too-old" | "error";

export interface BackendInfo {
  port?: number;
  token?: string;
  workspace?: string;
  error?: string;
  kind?: BackendProblem;
}

/** A model download in progress, from the engine's stdout. */
export interface DownloadProgress {
  name: string;
  done: number;
  total: number | null;
  unit: "B" | "files";
}

export interface SetupStep {
  label: string;
  command: string;
}

export interface AppInfo {
  platform: string;
  version: string;
  installSteps: SetupStep[];
  updateSteps: SetupStep[];
  cudaCommand: string | null;
  modelHelp: string;
  cliPath: string;
  dismissedTips: string[];
}

export interface AppSettings {
  model: string; // "auto" or a Hugging Face id
  effort: "low" | "medium" | "high";
  mode: Mode;
  modelsDir: string | null; // null = the default folder
}

export interface ModelPreset {
  id: string;
  file?: string;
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
  defaultModelsDir: string;
  freeSpaceGb: number | null;
  overridden: boolean;
}

declare global {
  interface Window {
    dragonfish?: {
      platform: string;
      getBackend: () => Promise<BackendInfo>;
      getAppInfo: () => Promise<AppInfo>;
      chooseWorkspace: () => Promise<{ ok: boolean }>;
      restartBackend: () => Promise<{ ok: boolean }>;
      stopBackend: () => Promise<void>;
      locateCli: () => Promise<{ ok: boolean }>;
      onBackendExit: (callback: (message: string, kind?: BackendProblem) => void) => void;
      onBackendRestarted: (callback: () => void) => void;
      onBackendStatus: (callback: (message: string) => void) => void;
      onBackendDownload: (callback: (progress: DownloadProgress) => void) => void;
      getSettings: () => Promise<SettingsInfo>;
      setAppearance: (appearance: Appearance) => Promise<{ ok: boolean }>;
      isDownloaded: (modelId: string, modelsDir?: string | null) => Promise<boolean>;
      pickModelsDir: () => Promise<{ dir: string; freeSpaceGb: number | null } | null>;
      freeSpace: (dir: string) => Promise<number | null>;
      saveSettings: (settings: AppSettings, sessionId: string | null) => Promise<{ ok: boolean; error?: string }>;
      onOpenSettings: (callback: () => void) => void;
      copyText: (text: string) => Promise<void>;
      dismissTip: (tip: string) => Promise<void>;
      popupMenu: (x: number, y: number) => Promise<void>;
      onUpdateReady: (callback: (version: string) => void) => void;
      installUpdate: () => Promise<void>;
    };
    __dragonfishSend?: (text: string) => void;
    __dragonfishReady?: boolean;
  }
}
