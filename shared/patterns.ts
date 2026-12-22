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
 * Whether an element can be bound to a slot: it has the slot's type, a
 * type that specializes it, or one that is Same as it. A slot without a type takes any element of its
 * kind.
 */
export function fitsSlot(
  slot: Pick<PatternSlotSummary, "typeId" | "kind">,
  element: { type?: string | null; data?: unknown },
  /** Which types a type fits (`fittingTypes`), or only those it specializes. */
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

/*
 * Shared pattern elements (catalog content): an element that is the same
 * wherever the pattern is used, such as a standard requirement. The first
 * insert into a model copies it; later inserts link to that one element
 * instead of copying it again (docs/decisions/patterns.md, K1 to K3).
 */

/** Whether a pattern element is shared by every insert into a model. */
export const isSharedElement = (data: unknown) => (data as DataLike)?.shared === true;

/*
 * Companion patterns: a metamodel type names patterns that its elements bring
 * along, such as a PLC's security requirements or a process's failure modes.
 * Each companion pattern has a slot the type fits; adding it binds the
 * element to that slot (K4 to K7).
 */
export const companionSchema = z.object({
  /** A pattern of the metamodel (or one it references) with a slot this type fits. */
  patternId: z.number().int(),
  /**
   * The diagram the content goes into, by name ("Security", "FMEA"); it is
   * created when missing, and the element is placed there too. Empty: the
   * diagram the element is in.
   */
  diagram: z.string().optional(),
});
export type Companion = z.infer<typeof companionSchema>;

/** The companions a metamodel type names in `data.companions`. */
export function companionsOf(data: unknown): Companion[] {
  const list = (data as DataLike)?.companions;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const parsed = companionSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** A companion as a model sees it: which type brings which pattern, and where it goes. */
export const companionListingSchema = z.object({
  /** The type that names the companion (elements of types specializing it bring it too). */
  typeId: z.string(),
  typeLabel: z.string(),
  patternId: z.number(),
  patternName: z.string(),
  /** The slot an element of the type takes. */
  slotId: z.string(),
  diagram: z.string().nullable(),
});
export type CompanionListing = z.infer<typeof companionListingSchema>;
