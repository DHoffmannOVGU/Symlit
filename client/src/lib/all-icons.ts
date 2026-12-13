import { useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";

/*
 * Every Lucide icon, by name, in one chunk that is fetched the first time an
 * element shows an icon that is not bundled (node-icons.ts) or the icon
 * search is used. Until then the editor carries only the bundled ones.
 */

interface AllIcons {
  /** The icon with this name (aliases such as `Code2` included), if Lucide has one. */
  get: (name: string) => LucideIcon | undefined;
  /** Every icon's name, once each, sorted. */
  names: readonly string[];
}

let loaded: AllIcons | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const isIcon = (value: unknown): value is LucideIcon =>
  typeof value === "object" && value !== null && "$$typeof" in value;

export function loadAllIcons(): Promise<void> {
  loading ??= import("lucide-react")
    .then((lucide) => {
      const byName = lucide as unknown as Record<string, unknown>;
      loaded = {
        get: (name) => {
          const found = name === "Icon" ? undefined : byName[name];
          return isIcon(found) ? found : undefined;
        },
        names: Object.keys(lucide.icons).sort(),
      };
      listeners.forEach((listener) => listener());
    })
    .catch((error) => {
      // Offline or a failed deploy: try again the next time an icon is needed.
      loading = null;
      console.error("Could not load the icon set:", error);
    });
  return loading;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The full icon set once it has arrived, else null. `wanted` starts loading it. */
export function useAllIcons(wanted: boolean): AllIcons | null {
  const icons = useSyncExternalStore(subscribe, () => loaded, () => null);
  if (wanted && !icons) void loadAllIcons();
  return icons;
}

/**
 * The names that match a search, best first: names starting with the query,
 * then names containing it. Spaces and case do not matter ("cooking pot"
 * finds `CookingPot`).
 */
export function searchIconNames(names: readonly string[], query: string, limit: number): string[] {
  const wanted = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!wanted) return [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const name of names) {
    const index = name.toLowerCase().indexOf(wanted);
    if (index === 0) starts.push(name);
    else if (index > 0) contains.push(name);
  }
  return [...starts, ...contains].slice(0, limit);
}
