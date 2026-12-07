import { z } from "zod";
import { getTypeAncestors } from "./metamodel-inheritance";

/*
 * Slots: pattern elements that are usually already there. Dropping a pattern
 * onto an element binds that element to a slot: the slot is not copied, and
 * the pattern's relationships to it are drawn to the element instead
 * (docs/decisions/patterns.md, S1 to S5).
 */

/** What a pattern element carries in `data.slot` when it is a slot. */
export const patternSlotSchema = z
  .object({
    /** What the slot stands for, e.g. "Input product". Defaults to the element's name. */
    label: z.string().optional(),
  })
  .passthrough();
export type PatternSlot = z.infer<typeof patternSlotSchema>;

/** A slot as the pattern list describes it. */
export const patternSlotSummarySchema = z.object({
  /** The pattern element that is the slot. */
  elementId: z.string(),
  label: z.string(),
  /** The type an element must have, or specialize, to be bound to the slot. */
  typeId: z.string().nullable(),
  typeLabel: z.string().nullable(),
  /** The element kind (`part`, `action`, ...), compared when the slot has no type. */
  kind: z.string(),
});
export type PatternSlotSummary = z.infer<typeof patternSlotSummarySchema>;

/** The placeholder a pattern's element names may contain; inserting fills it in. */
export const PATTERN_NAME_PLACEHOLDER = "{name}";

type DataLike = Record<string, unknown> | null | undefined;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** The slot a pattern element is, or null when it is an ordinary element. */
export function slotOf(data: unknown): PatternSlot | null {
  const slot = (data as DataLike)?.slot;
  if (slot === undefined || slot === null || slot === false) return null;
  const parsed = patternSlotSchema.safeParse(slot === true ? {} : slot);
  return parsed.success ? parsed.data : null;
}

/** Describes a pattern element that is a slot, for the pattern list. */
export function summarizeSlot(element: { id: string; type: string; data: unknown }): PatternSlotSummary | null {
  const slot = slotOf(element.data);
  if (!slot) return null;
  const data = (element.data ?? {}) as Record<string, unknown>;
  return {
    elementId: element.id,
    label: slot.label?.trim() || text(data.label).trim() || "Slot",
    typeId: text(data.typeId) || null,
    typeLabel: text(data.type) || null,
    kind: element.type,
  };
}

/**
 * Whether an element can be bound to a slot: it has the slot's type or a
 * type that specializes it. A slot without a type takes any element of its
 * kind.
 */
export function fitsSlot(
  slot: Pick<PatternSlotSummary, "typeId" | "kind">,
  element: { type?: string | null; data?: unknown },
  parentMap: Map<string, Set<string>>,
): boolean {
  if (!slot.typeId) return (element.type ?? "") === slot.kind;
  const typeId = text((element.data as DataLike)?.typeId);
  if (!typeId) return false;
  return getTypeAncestors(typeId, parentMap).has(slot.typeId);
}

type AttributeLike = { name?: unknown; value?: unknown; formula?: unknown; unit?: unknown };

const isEmpty = (attribute: AttributeLike) =>
  text(attribute.value).trim() === "" && text(attribute.formula).trim() === "";

/**
 * The bound element's data with the slot's attribute values filled in where
 * the element has the attribute but no value. The element's own values win;
 * attributes it does not have are not added. Null when nothing changes.
 */
export function fillEmptyValues(existing: unknown, fromSlot: unknown): Record<string, unknown> | null {
  const target = (existing ?? {}) as Record<string, unknown>;
  const source = (fromSlot ?? {}) as Record<string, unknown>;
  const own = Array.isArray(target.attributes) ? (target.attributes as AttributeLike[]) : [];
  const given = Array.isArray(source.attributes) ? (source.attributes as AttributeLike[]) : [];
  if (own.length === 0 || given.length === 0) return null;
  const byName = new Map(
    given.filter((attribute) => !isEmpty(attribute)).map((attribute) => [text(attribute.name).trim().toLowerCase(), attribute]),
  );
  let changed = false;
  const attributes = own.map((attribute) => {
    if (!isEmpty(attribute)) return attribute;
    const match = byName.get(text(attribute.name).trim().toLowerCase());
    if (!match) return attribute;
    changed = true;
    const filled: Record<string, unknown> = { ...attribute };
    if (text(match.formula).trim()) filled.formula = match.formula;
    else filled.value = match.value;
    if (!text(attribute.unit) && text(match.unit)) filled.unit = match.unit;
    return filled;
  });
  return changed ? { ...target, attributes } : null;
}
