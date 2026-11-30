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

// A preset is downloaded when its weights are in <modelsDir>/<repo name>/: one GGUF file, or
// an MLX folder (config.json plus .safetensors files).
function isDownloaded(modelsDir, preset) {
  const dir = path.join(modelsDir, preset.id.split("/").pop());
  try {
    if (preset.file) return fs.statSync(path.join(dir, preset.file)).isFile();
    return (
      fs.existsSync(path.join(dir, "config.json")) &&
      fs.readdirSync(dir).some((f) => f.endsWith(".safetensors"))
    );
  } catch {
    return false;
  }
}

module.exports = { AUTO_MODEL, isDownloaded };
