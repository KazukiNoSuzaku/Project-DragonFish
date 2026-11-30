// Everything that differs between operating systems lives in this folder, one file per OS,
// like dragonfish/platform/ in the backend. main.cjs only calls the functions below.
//
// To port the app to another OS: copy the closest file (darwin.cjs for Linux), adjust it, and
// add it to IMPLEMENTATIONS. Every file must export the same names as win32.cjs.

const IMPLEMENTATIONS = {
  win32: () => require("./win32.cjs"),
  darwin: () => require("./darwin.cjs"),
};

// Until a Linux file exists, Linux uses the macOS one: same paths and conventions, no MLX
// presets that would apply (the backend swaps an MLX model for its GGUF twin).
const load = IMPLEMENTATIONS[process.platform] || IMPLEMENTATIONS.darwin;

module.exports = load();
