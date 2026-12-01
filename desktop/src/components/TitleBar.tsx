// The title bar on Windows. The window has no native title bar (titleBarStyle "hidden"):
// this strip is the drag area, holds the ☰ menu button, and leaves room on the right for the
// minimise/maximise/close buttons Windows draws over it (the "window controls overlay").
// macOS keeps its own inset traffic lights, so nothing is drawn there.

import { IS_WINDOWS } from "../platform";
import { Logo } from "./Logo";

export function TitleBar({ title }: { title?: string }) {
  if (!IS_WINDOWS) return null;
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    window.dragonfish?.popupMenu(r.left, r.bottom); // File / Edit / View / Help
  };
  return (
    <div className="titlebar drag">
      <button className="titlebar-menu" onClick={openMenu} title="Menu" aria-label="Menu" aria-haspopup="menu">
        ☰
      </button>
      <Logo size={18} decor={false} />
      <span className="titlebar-name">DragonFish</span>
      {title && <span className="titlebar-title">{title}</span>}
    </div>
  );
}
