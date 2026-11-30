// The OS the app runs on, for wording, shortcut labels and the title bar. Behaviour that
// differs by OS belongs in electron/platform/; the page only adapts how things look and read.

export const PLATFORM = window.dragonfish?.platform ?? "web";
export const IS_MAC = PLATFORM === "darwin";
export const IS_WINDOWS = PLATFORM === "win32";

/** "⌘," on a Mac, "Ctrl+," elsewhere: the label for a CmdOrCtrl accelerator. */
export function shortcut(key: string): string {
  return IS_MAC ? `⌘${key}` : `Ctrl+${key}`;
}

/** "your Mac" / "your PC" / "your computer", for sentences about where things run. */
export const THIS_COMPUTER = IS_MAC ? "your Mac" : IS_WINDOWS ? "your PC" : "your computer";
