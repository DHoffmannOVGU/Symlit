import { z } from "zod";
import { getMagicRelationTypeDefinition } from "./metamodel-setup";

/*
 * How a metamodel draws one of its relationships (#680): solid, dashed or
 * dotted, what stands at each end, and whether models write its name on the
 * line. So that a metamodel can bring the lines of its method, as its symbols
 * do for the elements (element-style.ts).
 *
 * It is stored on the metamodel's relationship as `data.notation`, and only
 * what differs from the kind of relationship (`kindNotation`). Models follow
 * it and store nothing. (`lineStyle`, `sourceArrow` and `targetArrow` are
 * older settings, filled in on every line without being asked, so they do not
 * say that somebody chose them.)
 */

export const lineStyles = ["solid", "dashed", "dotted"] as const;
export type LineStyle = (typeof lineStyles)[number];

/** What stands at an end of a line. */
export const lineEnds = [
  "none",
  "arrow",
  "arrow-filled",
  "triangle",
  "diamond",
  "diamond-filled",
  "circle",
  "circle-filled",
  "slash",
] as const;
export type LineEnd = (typeof lineEnds)[number];

export const lineNotationSchema = z.object({
  line: z.enum(lineStyles).optional(),
  source: z.enum(lineEnds).optional(),
  target: z.enum(lineEnds).optional(),
  /** Models do not write the relationship's name on the line; it shows when the line is pointed at or selected. */
  hideName: z.boolean().optional(),
});
export type LineNotation = z.infer<typeof lineNotationSchema>;

/** How a kind of relationship is drawn without a notation of its own. */
export function kindNotation(edgeType?: string | null): Required<LineNotation> {
  const { semantics } = getMagicRelationTypeDefinition(edgeType ?? "association");
  return {
    line: semantics.lineStyle,
    source: semantics.sourceMarker === "aggregation" ? "diamond" : semantics.sourceMarker === "composition" ? "diamond-filled" : "none",
    target:
      semantics.targetMarker === "generalization" ? "triangle" : semantics.targetMarker === "arrowclosed" ? "arrow-filled" : semantics.targetMarker,
    hideName: false,
  };
}

/** The notation stored on a relationship; what cannot be read of it is left out. */
export function readLineNotation(data: unknown): LineNotation | undefined {
  const stored = data && typeof data === "object" ? (data as { notation?: unknown }).notation : undefined;
  if (!stored || typeof stored !== "object") return undefined;
  const { line, source, target, hideName } = stored as Record<string, unknown>;
  const has = <T extends string>(values: readonly T[], value: unknown): value is T => (values as readonly unknown[]).includes(value);
  const notation: LineNotation = {
    ...(has(lineStyles, line) ? { line } : {}),
    ...(has(lineEnds, source) ? { source } : {}),
    ...(has(lineEnds, target) ? { target } : {}),
    ...(hideName === true ? { hideName } : {}),
  };
  return Object.keys(notation).length > 0 ? notation : undefined;
}

/** Only what differs from the kind of relationship; undefined when nothing does. */
export function notationToStore(notation: LineNotation | undefined, edgeType?: string | null): LineNotation | undefined {
  const usual = kindNotation(edgeType);
  const own = Object.fromEntries(
    Object.entries(notation ?? {}).filter(([key, value]) => value !== undefined && value !== usual[key as keyof LineNotation]),
  ) as LineNotation;
  return Object.keys(own).length > 0 ? own : undefined;
}

/** Whether a model's line leaves out its name: its relationship says so, and the line has no other name than that one's. */
export const nameIsHidden = (notation: LineNotation | undefined, relationName: string | undefined, lineName: unknown) =>
  notation?.hideName === true && typeof lineName === "string" && lineName.trim() === (relationName ?? "").trim();
