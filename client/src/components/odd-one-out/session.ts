import type { Distinction, Side } from "@shared/odd-one-out";
import type { GraphElement, GraphRelationship } from "@shared/related-formula";

/** What the server sends: the model with its calculated values, and how its elements look. */
export interface Model {
  elements: GraphElement[];
  relationships: GraphRelationship[];
  looks: Record<string, { icon?: string; color?: string }>;
}

/** The three on the table, from picking one to sorting the others. */
export interface Round {
  id: string;
  three: string[];
  step: "pick" | "name" | "sort";
  odd?: string;
  a: string;
  b: string;
  name: string;
  sides: Record<string, Side>;
  /** Elements in the order they were placed, to take the last one back. */
  placed: string[];
}

/** What was said about one type. It stays in this browser until it is kept. */
export interface Session {
  distinctions: Distinction[];
  seen: string[][];
  round: Round | null;
  hard: boolean;
}

export const emptySession = (): Session => ({ distinctions: [], seen: [], round: null, hard: false });
const storageKey = (projectId: number, typeId: string) => `symlit:odd-one-out:${projectId}:${typeId}`;

export function readSession(projectId: number, typeId: string, ids: string[]): Session {
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey(projectId, typeId)) ?? "null") as Session | null;
    if (!stored || !Array.isArray(stored.distinctions) || !Array.isArray(stored.seen)) return emptySession();
    // A round about an element that is gone by now cannot be finished.
    const known = new Set(ids);
    return stored.round && stored.round.three.some((id) => !known.has(id)) ? { ...stored, round: null } : stored;
  } catch {
    return emptySession();
  }
}

export function storeSession(projectId: number, typeId: string, session: Session) {
  try {
    window.localStorage.setItem(storageKey(projectId, typeId), JSON.stringify(session));
  } catch {
    // Without storage it lasts as long as the page.
  }
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "A, B and 3 more". */
export function listed(names: string[], most = 3): string {
  if (names.length <= most) return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, most - 1).join(", ")} and ${names.length - most + 1} more`;
}
