// Helpers shared by the per-OS files.

const fs = require("node:fs");
const path = require("node:path");

// "Automatic": the backend picks the model size from this machine's memory, like the CLI.
const AUTO_MODEL = {
  id: "auto",
  label: "Automatic",
  size: "0.5–6 GB",
  note: "Recommended. Picks the largest model that runs well on this computer.",
};

// The GGUF builds llama.cpp runs (Windows and Linux), smallest last.
const GGUF_PRESETS = [
  {
    id: "unsloth/Qwen3.5-9B-GGUF",
    file: "Qwen3.5-9B-Q4_K_M.gguf",
    label: "Qwen3.5 9B",
    size: "5.7 GB",
    note: "Best results. Needs an NVIDIA GPU with 8 GB, or 16 GB of RAM (slow on CPU).",
  },
  {
    id: "unsloth/Qwen3.5-4B-GGUF",
    file: "Qwen3.5-4B-Q4_K_M.gguf",
    label: "Qwen3.5 4B",
    size: "2.7 GB",
    note: "Good balance. For 12 GB of RAM or a 4 GB GPU.",
  },
  {
    id: "unsloth/Qwen3.5-2B-GGUF",
    file: "Qwen3.5-2B-Q4_K_M.gguf",
    label: "Qwen3.5 2B",
    size: "1.3 GB",
    note: "Light. For 8 GB of RAM.",
  },
  {
    id: "unsloth/Qwen3.5-0.8B-GGUF",
    file: "Qwen3.5-0.8B-Q4_K_M.gguf",
    label: "Qwen3.5 0.8B",
    size: "0.5 GB",
    note: "Smallest and fastest; simple tasks only. For 4 GB PCs.",
  },
];

// Is a model's weights in <modelsDir>/<repo name>/? `format` is the engine's on this OS:
// "gguf" (llama.cpp) = the preset's file, or for a model typed in, any .gguf in the folder
// (as the backend's find_weights does); "mlx" = config.json plus .safetensors files.
function isDownloaded(modelsDir, preset, format) {
  const dir = path.join(modelsDir, preset.id.split("/").pop());
  try {
    if (preset.file) return fs.statSync(path.join(dir, preset.file)).isFile();
    const files = fs.readdirSync(dir);
    if (format === "gguf") return files.some((f) => f.endsWith(".gguf") && !f.startsWith("mmproj"));
    return files.includes("config.json") && files.some((f) => f.endsWith(".safetensors"));
  } catch {
    return false;
  }
}

module.exports = { AUTO_MODEL, GGUF_PRESETS, isDownloaded };
