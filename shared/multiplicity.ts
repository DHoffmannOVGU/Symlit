/*
 * Multiplicities of a metamodel relationship, in UML notation.
 *
 * A relationship's `multiplicity` holds one range, or one per end written
 * `<source end> : <target end>`:
 *
 *   "1..*"        each source element has 1 or more targets
 *   "2..* : 1..2" each target has 2 or more sources, each source 1 or 2 targets
 *
 * As in UML, the range at an end says how many elements at that end one
 * element at the other end is linked to. A single range is the target end,
 * which is how the field has always been described ("how many target elements").
 *
 * A range is `n`, `n..m`, `n..*` or `*`; `n` and `N` also stand for "many".
 * Browser-safe: no database imports.
 */

export interface MultiplicityRange {
  min: number;
  /** null: no upper bound. */
  max: number | null;
}

export interface RelationshipMultiplicity {
  /** How many source elements one target element has. */
  source?: MultiplicityRange;
  /** How many target elements one source element has. */
  target?: MultiplicityRange;
}

const MANY = new Set(["*", "n", "N"]);

const parseBound = (text: string): number | null | undefined => {
  if (MANY.has(text)) return null;
  if (/^\d+$/.test(text)) return Number(text);
  return undefined;
};

/** Parses one range such as `1`, `0..1`, `2..*`, `*`. Returns undefined when it is not one. */
export function parseMultiplicityRange(text: string): MultiplicityRange | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const parts = trimmed.split(/\s*\.\.\s*/);
  if (parts.length === 1) {
    const bound = parseBound(parts[0]);
    if (bound === undefined) return undefined;
    // "*" alone means 0..*; "3" alone means exactly 3.
    return bound === null ? { min: 0, max: null } : { min: bound, max: bound };
  }
  if (parts.length !== 2) return undefined;
  const min = parseBound(parts[0]);
  const max = parseBound(parts[1]);
  if (min === undefined || min === null || max === undefined) return undefined;
  if (max !== null && max < min) return undefined;
  return { min, max };
}

/**
 * Parses a relationship's multiplicity field. Text that is not a multiplicity
 * gives an empty result, so it stays a note on the line and is not checked.
 */
export function parseRelationshipMultiplicity(text: string | null | undefined): RelationshipMultiplicity {
  if (typeof text !== "string" || !text.trim()) return {};
  const ends = text.split(":");
  if (ends.length === 1) {
    const target = parseMultiplicityRange(ends[0]);
    return target ? { target } : {};
  }
  if (ends.length !== 2) return {};
  const source = parseMultiplicityRange(ends[0]);
  const target = parseMultiplicityRange(ends[1]);
  if (!source || !target) return {};
  return { source, target };
}

export const formatMultiplicityRange = (range: MultiplicityRange) =>
  range.max === null
    ? `${range.min}..*`
    : range.min === range.max
      ? `${range.min}`
      : `${range.min}..${range.max}`;

/** Whether a range constrains anything (0..* does not). */
export const isConstraining = (range: MultiplicityRange | undefined): range is MultiplicityRange =>
  !!range && (range.min > 0 || range.max !== null);
