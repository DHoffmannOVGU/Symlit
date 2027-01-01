import { isMagicNodeType, magicNodeTypeCatalog, type MagicNodeType } from "@shared/metamodel-setup";

/**
 * The built-in element kinds (Object, Behavior, Concern, ...) as the editor shows them: name, icon,
 * description and built-in type id from `magicNodeTypeCatalog`, plus what only the editor needs. A new kind is added
 * there and here; the renderers, the sidebar and the metamodel's built-in types all read this table.
 */
const EDITOR_KINDS: Record<MagicNodeType, {
  /** Accent colour of an element or type of this kind that has no colour of its own. */
  color: string;
  /** How the sidebar describes the built-in type. */
  builtInDescription: string;
}> = {
  partdef: { color: "#22c55e", builtInDescription: "Generic structural type." },
  actiondef: { color: "#f59e0b", builtInDescription: "Generic behavior type." },
  concerndef: { color: "#a855f7", builtInDescription: "Generic concern type." },
  agentdef: { color: "#0ea5e9", builtInDescription: "Generic performer type." },
  requirementdef: { color: "#14b8a6", builtInDescription: "Generic need type." },
  eventdef: { color: "#ec4899", builtInDescription: "Generic event type." },
  capabilitydef: { color: "#6366f1", builtInDescription: "Generic capability type." },
  measuredef: { color: "#ea580c", builtInDescription: "Generic measure type." },
  interfacedef: { color: "#64748b", builtInDescription: "Generic interface type." },
};

/** Every built-in kind, in the catalog's order. */
export const ELEMENT_KINDS = magicNodeTypeCatalog.map((kind) => ({ ...kind, ...EDITOR_KINDS[kind.id] }));

/** Accent colour of each kind (see `EDITOR_KINDS`). */
export const ELEMENT_KIND_COLORS = Object.fromEntries(
  ELEMENT_KINDS.map((kind) => [kind.id, kind.color]),
) as Record<MagicNodeType, string>;

/** Whether a node type is one of the built-in kinds (a metamodel element), not e.g. an instance model's `part`. */
export const isElementKind = isMagicNodeType;

/** Icon and colour of an element kind when it has none of its own; anything else is drawn as an Object. */
export function elementKindStyle(kind: string | undefined): { icon: string; color: string } {
  const found = ELEMENT_KINDS.find((entry) => entry.id === (isElementKind(kind) ? kind : "partdef"))!;
  return { icon: found.iconName, color: found.color };
}
