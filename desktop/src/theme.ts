// Which theme the app shows. "system" follows the OS: Sumi Ink in light mode, Pearl Glow in
// dark mode. The choice is saved by the Electron main process (which also sets the window
// background and native controls) and cached in localStorage so the first paint is right.

import { useEffect, useState } from "react";
import type { Appearance } from "./protocol";

export type ThemeId = Exclude<Appearance, "system">;

export interface ThemeInfo {
  id: Appearance;
  label: string;
  note: string;
}

export const THEMES: ThemeInfo[] = [
  { id: "system", label: "Match system", note: "Sumi Ink in light mode, Pearl Glow in dark mode." },
  { id: "sumi", label: "Sumi Ink", note: "Light: ink on washi paper, a seal-red accent." },
  { id: "pearl", label: "Pearl Glow", note: "Dark: pearl and gold on black." },
  { id: "crimson", label: "Crimson Moon", note: "Dark: bone white and crimson under a blood moon." },
  { id: "silver", label: "Silver Koi", note: "Dark: quiet monochrome silver with a star-white highlight." },
  { id: "storm", label: "Storm Cloud", note: "Dark: cream and vermilion on lacquer, like a woodblock print." },
  { id: "abyss", label: "Abyss", note: "Dark: deep-sea blues under shafts of light." },
];

const STORAGE_KEY = "dragonfish-appearance";
const LIGHT = "(prefers-color-scheme: light)";

export function isAppearance(value: unknown): value is Appearance {
  return THEMES.some((t) => t.id === value);
}

export function resolveTheme(appearance: Appearance): ThemeId {
  if (appearance !== "system") return appearance;
  return window.matchMedia(LIGHT).matches ? "sumi" : "pearl";
}

export function savedAppearance(): Appearance {
  const cached = localStorage.getItem(STORAGE_KEY);
  return isAppearance(cached) ? cached : "system";
}

/** Show `appearance` now (before React renders, too). */
export function applyTheme(appearance: Appearance): void {
  localStorage.setItem(STORAGE_KEY, appearance);
  document.documentElement.dataset.theme = resolveTheme(appearance);
  window.dispatchEvent(new Event("dragonfish-theme"));
}

/** Change the theme everywhere: this page, the saved setting, the window background. */
export function setAppearance(appearance: Appearance): void {
  applyTheme(appearance);
  window.dragonfish?.setAppearance(appearance);
}

/** Keep the page's theme in sync with the saved setting and with the OS's light/dark changes. */
export function useThemeSync(): void {
  useEffect(() => {
    window.dragonfish?.getSettings().then((info) => {
      if (isAppearance(info.appearance)) applyTheme(info.appearance);
    });
    const media = window.matchMedia(LIGHT);
    const onSystemChange = () => applyTheme(savedAppearance());
    media.addEventListener("change", onSystemChange);
    return () => media.removeEventListener("change", onSystemChange);
  }, []);
}

/** The theme being shown, updated when it changes. */
export function useCurrentTheme(): ThemeId {
  const read = () => (document.documentElement.dataset.theme as ThemeId) || resolveTheme(savedAppearance());
  const [theme, setTheme] = useState<ThemeId>(read);
  useEffect(() => {
    const update = () => setTheme(read());
    window.addEventListener("dragonfish-theme", update);
    return () => window.removeEventListener("dragonfish-theme", update);
  }, []);
  return theme;
}
