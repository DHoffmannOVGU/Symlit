/**
 * The variants desk (an experiment): what its page works out in the browser.
 * The model itself is worked out on the server (shared/what-if.ts).
 */
import { marginOf, type CheckState, type WhatIfCheck, type WhatIfDesk, type WhatIfNumber, type WhatIfOverride } from "@shared/what-if";

/** Other values for some numbers, by the number's key. */
export type Values = Record<string, number>;

export interface Variant {
  id: string;
  name: string;
  values: Values;
}

/** How far a number's slider goes: its range in the model, or half and one and a half times its value. */
export interface Span {
  lo: number;
  hi: number;
  /** Whether both ends come from the model's range. */
  given: boolean;
}

export function spanOf(number: Pick<WhatIfNumber, "value" | "min" | "max">): Span {
  const { value, min, max } = number;
  const reach = value === 0 ? 1 : Math.abs(value) * 0.5;
  let lo = min ?? value - reach;
  let hi = max ?? value + reach;
  // A number that is never negative in the model's range, or by its value, does not go below 0.
  if (min === undefined && value >= 0) lo = Math.max(0, lo);
  if (lo > hi) [lo, hi] = [hi, lo];
  // A value outside its range is still on its slider.
  lo = Math.min(lo, value);
  hi = Math.max(hi, value);
  if (lo === hi) hi = lo + 1;
  return { lo, hi, given: min !== undefined && max !== undefined };
}

/** A slider step that reads well: about 200 stops, on 1, 2 or 5; whole numbers stay whole. */
export function stepOf(span: Span, value: number): number {
  const raw = (span.hi - span.lo) / 200;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const nice = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= raw) ?? raw;
  const whole = [span.lo, span.hi, value].every(Number.isInteger);
  return whole ? Math.max(1, Math.round(nice)) : nice;
}

/** A value on its slider's stops, without float noise. */
export function snap(value: number, span: Span, step: number): number {
  const snapped = span.lo + Math.round((value - span.lo) / step) * step;
  return Number(Math.min(span.hi, Math.max(span.lo, snapped)).toPrecision(10));
}

/** A number as the desk shows it: at most four significant digits below 10,000, grouped above. */
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const abs = Math.abs(value);
  if (abs >= 10000) return Math.round(value).toLocaleString("en-US").replace(/,/g, "\u202f");
  if (abs === 0) return "0";
  return String(Number(value.toPrecision(abs >= 1000 ? 5 : 4)));
}

export const withUnit = (text: string, unit?: string) => (unit ? `${text}\u00a0${unit}` : text);

/** The model's value with what a column changes. */
export const valueIn = (number: WhatIfNumber, values: Values) => values[number.key] ?? number.value;

export function overridesOf(values: Values, numbers: ReadonlyMap<string, WhatIfNumber>): WhatIfOverride[] {
  return Object.entries(values).flatMap(([key, value]) => {
    const number = numbers.get(key);
    return number && value !== number.value ? [{ elementId: number.elementId, attributeId: number.attributeId, value }] : [];
  });
}

/** An element whose rules rest on numbers: something to look at on its own. */
export interface Scope {
  elementId: string;
  name: string;
  type: string;
  checks: number;
  /** How many of them compare two numbers, so that the desk can show a distance. */
  comparisons: number;
}

export function scopesOf(desk: WhatIfDesk): Scope[] {
  const scopes = new Map<string, Scope>();
  for (const check of desk.checks) {
    if (check.reads.length === 0) continue;
    const scope = scopes.get(check.elementId) ?? { elementId: check.elementId, name: check.elementName, type: check.elementType, checks: 0, comparisons: 0 };
    scope.checks += 1;
    if (check.operator) scope.comparisons += 1;
    scopes.set(check.elementId, scope);
  }
  return Array.from(scopes.values()).sort((a, b) => b.comparisons - a.comparisons || b.checks - a.checks);
}

/** The whole model when it is small; otherwise the element with the most rules that compare numbers. */
export function defaultScope(desk: WhatIfDesk, scopes: Scope[]): string | null {
  if (desk.numbers.length <= 14 || scopes.length <= 1) return null;
  return scopes[0].elementId;
}

/**
 * What the desk shows for one element, or (null) for the whole model: the
 * rules that rest on numbers, and those numbers, the ones with a range and
 * the ones most rules rest on first within each element.
 */
export function scoped(desk: WhatIfDesk, elementId: string | null): { checks: WhatIfCheck[]; numbers: WhatIfNumber[] } {
  const checks = desk.checks.filter((check) => check.reads.length > 0 && (elementId === null || check.elementId === elementId));
  const counts = new Map<string, number>();
  for (const check of checks) for (const key of check.reads) counts.set(key, (counts.get(key) ?? 0) + 1);
  const numbers = desk.numbers.filter((number) => counts.has(number.key));
  return { checks, numbers };
}

/** What taking one number from its lowest to its highest value does to the rules, the other numbers left alone. */
export interface NumberEffect {
  key: string;
  /** Whether the model gives the number a range: such a number is meant to vary. */
  ranged: boolean;
  /** The rules it turns on or off on its own. */
  turns: string[];
  /** The rules whose distance to the limit it moves, with by how much of the limit. */
  moves: Array<{ checkId: string; share: number }>;
}

export function effectOf(
  number: Pick<WhatIfNumber, "key" | "min" | "max">,
  checks: WhatIfCheck[],
  atLo: (check: WhatIfCheck) => CheckState | undefined,
  atHi: (check: WhatIfCheck) => CheckState | undefined,
): NumberEffect {
  const effect: NumberEffect = { key: number.key, ranged: number.min !== undefined || number.max !== undefined, turns: [], moves: [] };
  for (const check of checks) {
    const lo = atLo(check);
    const hi = atHi(check);
    if (!lo || !hi) continue;
    if (lo.holds !== hi.holds) effect.turns.push(check.id);
    const from = marginIn(check, lo);
    const to = marginIn(check, hi);
    if (from === null || to === null || from === to) continue;
    effect.moves.push({ checkId: check.id, share: Math.abs(to - from) / (Math.abs(lo.right ?? 0) || Math.abs(from) || 1) });
  }
  return effect;
}

/**
 * The two numbers the map starts with: the one that turns the most rules
 * (then: moves them most), among the numbers with a range in the model where there are two, and the strongest one that turns or moves a rule
 * the first does not, so that the map has two lines that cross where it can.
 */
export function defaultAxes(effects: NumberEffect[]): [string, string] | null {
  if (effects.length < 2) return null;
  const score = (effect: NumberEffect) => effect.turns.length * 1000 + effect.moves.reduce((sum, move) => sum + Math.min(move.share, 10), 0);
  // Numbers the model gives a range are the ones meant to vary: they come first where two of them do something.
  const ranged = effects.filter((effect) => effect.ranged && effect.turns.length + effect.moves.length > 0);
  const ranked = [...(ranged.length >= 2 ? ranged : effects)].sort((a, b) => score(b) - score(a));
  const first = ranked[0];
  const reached = new Set([...first.turns, ...first.moves.map((move) => move.checkId)]);
  const turnsAnother = ranked.slice(1).find((effect) => effect.turns.some((id) => !reached.has(id)));
  const movesAnother = ranked.slice(1).find((effect) => effect.moves.some((move) => !reached.has(move.checkId)));
  return [first.key, (turnsAnother ?? movesAnother ?? ranked[1]).key];
}

/** A check's distance to its limit in a scenario, or null where its sides are not numbers. */
export function marginIn(check: WhatIfCheck, state: CheckState | undefined): number | null {
  if (!check.operator || !state || state.left === undefined || state.right === undefined) return null;
  return marginOf(check.operator, state.left, state.right);
}

/**
 * Where a field over a grid crosses 0 (marching squares): line pieces in
 * grid coordinates, a sample at each whole number. Null samples have no line.
 */
export function contourSegments(field: ReadonlyArray<number | null>, columns: number, rows: number): Array<[number, number, number, number]> {
  const segments: Array<[number, number, number, number]> = [];
  const at = (column: number, row: number) => field[row * columns + column];
  for (let row = 0; row < rows - 1; row++) {
    for (let column = 0; column < columns - 1; column++) {
      const corners = [at(column, row), at(column + 1, row), at(column + 1, row + 1), at(column, row + 1)];
      if (corners.some((corner) => corner === null || corner === undefined)) continue;
      const [a, b, c, d] = corners as number[];
      const crossings: Array<[number, number]> = [];
      const cross = (v1: number, v2: number, x1: number, y1: number, x2: number, y2: number) => {
        if (v1 < 0 === v2 < 0) return;
        const t = v1 / (v1 - v2);
        crossings.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]);
      };
      cross(a, b, column, row, column + 1, row);
      cross(b, c, column + 1, row, column + 1, row + 1);
      cross(c, d, column + 1, row + 1, column, row + 1);
      cross(d, a, column, row + 1, column, row);
      for (let index = 0; index + 1 < crossings.length; index += 2) {
        segments.push([crossings[index][0], crossings[index][1], crossings[index + 1][0], crossings[index + 1][1]]);
      }
    }
  }
  return segments;
}

const storageKey = (projectId: number) => `symlit.variants-desk.${projectId}`;

/** The variants saved for a project, in this browser (an experiment: they are not part of the model). */
export function loadVariants(projectId: number): Variant[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey(projectId)) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((entry): Variant[] => {
      if (!entry || typeof entry.id !== "string" || typeof entry.name !== "string" || typeof entry.values !== "object" || !entry.values) return [];
      const values: Values = {};
      for (const [key, value] of Object.entries(entry.values as Record<string, unknown>)) {
        if (typeof value === "number" && Number.isFinite(value)) values[key] = value;
      }
      return [{ id: entry.id, name: entry.name, values }];
    });
  } catch {
    return [];
  }
}

export function saveVariants(projectId: number, variants: Variant[]) {
  try {
    window.localStorage.setItem(storageKey(projectId), JSON.stringify(variants));
  } catch {
    // A full or closed storage: the variants live until the page is left.
  }
}

/** "Variant 1", "Variant 2", …: the first that is not taken. */
export function nextVariantName(variants: Variant[]): string {
  const taken = new Set(variants.map((variant) => variant.name.trim().toLowerCase()));
  for (let index = variants.length + 1; ; index++) {
    if (!taken.has(`variant ${index}`)) return `Variant ${index}`;
  }
}
