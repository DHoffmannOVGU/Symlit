import { useSyncExternalStore } from "react";

/**
 * Light, dark or the system's setting. The choice is kept in this browser
 * (localStorage) and applied as the `dark` class on <html>; client/index.html
 * applies it before the app loads so a dark page never flashes white.
 */
export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "symlit-theme";
const THEME_PREFERENCES: ThemePreference[] = ["light", "dark", "system"];

const listeners = new Set<() => void>();

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : false;
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored && (THEME_PREFERENCES as string[]).includes(stored)) return stored as ThemePreference;
  } catch {
    // Storage can be unavailable (private mode, blocked cookies): follow the system.
  }
  return "system";
}

export function resolveTheme(preference: ThemePreference, prefersDark = systemPrefersDark()): ResolvedTheme {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

function applyTheme(preference: ThemePreference) {
  const resolved = resolveTheme(preference);
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.dataset.theme = resolved;
}

export function setThemePreference(preference: ThemePreference) {
  try {
    if (preference === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Not kept, but still applied for this page.
  }
  applyTheme(preference);
  for (const listener of listeners) listener();
}

let mediaQueryWatched = false;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!mediaQueryWatched && typeof window !== "undefined" && typeof window.matchMedia === "function") {
    mediaQueryWatched = true;
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (readThemePreference() === "system") applyTheme("system");
      for (const notify of listeners) notify();
    });
    // Another tab changed the theme.
    window.addEventListener("storage", (event) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      applyTheme(readThemePreference());
      for (const notify of listeners) notify();
    });
  }
  return () => listeners.delete(listener);
}

function snapshot(): string {
  return `${readThemePreference()}:${document.documentElement.classList.contains("dark") ? "dark" : "light"}`;
}

/** The stored preference and the theme actually shown. */
export function useTheme(): { preference: ThemePreference; resolved: ResolvedTheme; setPreference: (p: ThemePreference) => void } {
  const value = useSyncExternalStore(subscribe, snapshot, () => "system:light");
  const [preference, resolved] = value.split(":") as [ThemePreference, ResolvedTheme];
  return { preference, resolved, setPreference: setThemePreference };
}
