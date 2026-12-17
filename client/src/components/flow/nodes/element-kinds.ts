import { magicNodeTypeCatalog, magicNodeTypeEnum, type MagicNodeType } from "@shared/metamodel-setup";

/**
 * The built-in element kinds (Object, Behavior, Concern, ...) as the editor shows them: name, icon
 * and description from `magicNodeTypeCatalog`, plus what only the editor needs. A new kind is added
 * there and here; the renderers, the sidebar and the metamodel's built-in types all read this table.
 */
const EDITOR_KINDS: Record<MagicNodeType, {
  /** Accent colour of an element or type of this kind that has no colour of its own. */
  color: string;
  /** Id of the kind's built-in type, which models can use without a metamodel defining it. Stored in project files. */
  builtInTypeId: string;
  /** How the sidebar describes the built-in type. */
  builtInDescription: string;
}> = {
  partdef: { color: "#22c55e", builtInTypeId: "__default_part__", builtInDescription: "Generic structural type." },
  actiondef: { color: "#f59e0b", builtInTypeId: "__default_action__", builtInDescription: "Generic behavior type." },
  concerndef: { color: "#a855f7", builtInTypeId: "__default_concern__", builtInDescription: "Generic concern type." },
  agentdef: { color: "#0ea5e9", builtInTypeId: "__default_agent__", builtInDescription: "Generic performer type." },
  requirementdef: { color: "#14b8a6", builtInTypeId: "__default_requirement__", builtInDescription: "Generic need type." },
  eventdef: { color: "#ec4899", builtInTypeId: "__default_event__", builtInDescription: "Generic event type." },
  capabilitydef: { color: "#6366f1", builtInTypeId: "__default_capability__", builtInDescription: "Generic capability type." },
  measuredef: { color: "#ea580c", builtInTypeId: "__default_measure__", builtInDescription: "Generic measure type." },
};

/** Every built-in kind, in the catalog's order. */
export const ELEMENT_KINDS = magicNodeTypeCatalog.map((kind) => ({ ...kind, ...EDITOR_KINDS[kind.id] }));

/** Accent colour of each kind (see `EDITOR_KINDS`). */
export const ELEMENT_KIND_COLORS = Object.fromEntries(
  ELEMENT_KINDS.map((kind) => [kind.id, kind.color]),
) as Record<MagicNodeType, string>;

/** Whether a node type is one of the built-in kinds (a metamodel element), not e.g. an instance model's `part`. */
export const isElementKind = (value: unknown): value is MagicNodeType =>
  (magicNodeTypeEnum as readonly unknown[]).includes(value);

/** Icon and colour of an element kind when it has none of its own; anything else is drawn as an Object. */
export function elementKindStyle(kind: string | undefined): { icon: string; color: string } {
  const found = ELEMENT_KINDS.find((entry) => entry.id === (isElementKind(kind) ? kind : "partdef"))!;
  return { icon: found.iconName, color: found.color };
}
