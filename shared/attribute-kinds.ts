import type { ValidationIssue } from "./model-validation";

/**
 * The kinds an attribute can have, as they are stored, with the names the
 * editor shows. A file can hold any text there; an unknown kind behaves like
 * a text that formulas and checks skip, so it is worth naming (#196).
 */
export const ATTRIBUTE_KIND_LABELS = {
  string: "Text",
  number: "Number",
  derived: "Derived Formula",
  related: "Related Formula",
  stock: "Stock",
  check: "Check",
  boolean: "Yes/No",
  date: "Date",
  list: "Choice",
  multiselect: "Multiselect",
  table: "Lookup table",
} as const;

const CALCULATED_KINDS: ReadonlySet<unknown> = new Set(["derived", "related", "stock", "check"]);

/** Whether an attribute of this kind has a formula that gives its value, instead of an entered one. */
export const isCalculatedKind = (kind: unknown) => CALCULATED_KINDS.has(kind);

/** Whether an attribute of this kind is a check on a requirement: a condition, whose value says whether it is met (shared/requirement-check.ts). */
export const isCheckKind = (kind: unknown) => kind === "check";

/** Whether an attribute of this kind is a number, entered or calculated: it has a unit, and can have a range. */
export const isNumericKind = (kind: unknown) => kind === "number" || (isCalculatedKind(kind) && !isCheckKind(kind));

/** What files written by hand call a kind, and the kind they mean. */
const KIND_ALIASES: Record<string, keyof typeof ATTRIBUTE_KIND_LABELS> = {
  text: "string",
  bool: "boolean",
  yesno: "boolean",
  "yes/no": "boolean",
  choice: "list",
  "lookup table": "table",
};

const isKind = (kind: string): kind is keyof typeof ATTRIBUTE_KIND_LABELS =>
  Object.prototype.hasOwnProperty.call(ATTRIBUTE_KIND_LABELS, kind);

/** The kind a file's text names: itself, or the one it is another word for; anything else stays as it is. */
export function knownAttributeKind(kind: string): string {
  const lower = kind.trim().toLowerCase();
  if (isKind(lower)) return lower;
  return Object.prototype.hasOwnProperty.call(KIND_ALIASES, lower) ? KIND_ALIASES[lower] : kind;
}

/** An element's or relationship's data with its attributes' kinds as Symlit names them; the same object when they are already. */
export function withKnownAttributeKinds<T>(data: T): T {
  const attributes = (data as { attributes?: unknown } | null | undefined)?.attributes;
  if (!Array.isArray(attributes)) return data;
  let changed = false;
  const named = attributes.map((attribute) => {
    if (!attribute || typeof attribute !== "object" || typeof attribute.type !== "string") return attribute;
    const type = knownAttributeKind(attribute.type);
    if (type === attribute.type) return attribute;
    changed = true;
    return { ...attribute, type };
  });
  return changed ? { ...data, attributes: named } : data;
}

interface KindHolder {
  id: string;
  name?: string;
  attributes?: Array<{ name?: string; type?: string }>;
}

/** Attributes of a kind there is not (`range`, `numbr`): one issue per attribute name and kind, naming its elements. */
export function unknownKindIssues(holders: Iterable<KindHolder>, type: "node" | "edge" = "node"): ValidationIssue[] {
  const groups = new Map<string, { attribute: string; kind: string; ids: string[]; names: string[] }>();
  for (const holder of Array.from(holders)) {
    for (const attribute of holder.attributes ?? []) {
      if (typeof attribute?.type !== "string" || !attribute.type || isKind(attribute.type)) continue;
      const name = attribute.name?.trim() || "an attribute";
      const key = `${name.toLowerCase()}\u0000${attribute.type}`;
      const group = groups.get(key) ?? { attribute: name, kind: attribute.type, ids: [], names: [] };
      group.ids.push(holder.id);
      group.names.push(holder.name?.trim() || (type === "node" ? "an element" : "a relationship"));
      groups.set(key, group);
    }
  }
  const kinds = Object.values(ATTRIBUTE_KIND_LABELS).join(", ");
  return Array.from(groups.values()).map(({ attribute, kind, ids, names }) => ({
    type,
    id: ids[0],
    message: `"${attribute}" of ${names[0]}${ids.length > 1 ? ` and ${ids.length - 1} more` : ""} has the unknown kind "${kind}": formulas and checks do not read it as a value of its kind. Choose one of ${kinds}.`,
    ...(type === "node" && ids.length > 1 ? { relatedNodeIds: ids } : {}),
  }));
}
