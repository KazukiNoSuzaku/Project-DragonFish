// Everything that differs between operating systems lives in this folder, one file per OS,
// like dragonfish/platform/ in the backend. main.cjs only calls the functions below.
//
// To port the app to another OS: copy the closest file, adjust it, and add it to
// IMPLEMENTATIONS. Every file must export the same names as win32.cjs.

const IMPLEMENTATIONS = {
  win32: () => require("./win32.cjs"),
  darwin: () => require("./darwin.cjs"),
  linux: () => require("./linux.cjs"),
};

// Other Unix-likes (FreeBSD, ...) are closest to Linux: llama.cpp, the same paths.
const load = IMPLEMENTATIONS[process.platform] || IMPLEMENTATIONS.linux;

module.exports = load();
