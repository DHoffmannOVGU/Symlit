import type { Edge, Node } from "@xyflow/react";
import type { MagicRelationType } from "@shared/metamodel-setup";
import type { LineNotation } from "@shared/line-notation";
import type { EdgeRoute } from "@shared/edge-route";
import type { AttributeMetadataEntry } from "@shared/attribute-metadata";
import type { AttributeRange } from "@shared/attribute-range";
import type { CheckRelationship } from "@shared/requirement-check";

export type AnchorSide = "top" | "right" | "bottom" | "left";

/** Visual weight applied to a node decorated by a Model Rules violation. */
export type NodeRuleEmphasis = "none" | "soft" | "strong";

export interface EdgeAnchor {
  side: AnchorSide;
  offset: number;
}

export interface NodeAttribute {
  id: string;
  name: string;
  description?: string;
  value: string;
  unit: string;
  type: "string" | "number" | "boolean" | "date" | "list" | "multiselect" | "derived" | "related" | "stock" | "check" | "table";
  formula?: string;
  options?: string[];
  /** Where the value comes from, who entered it, …: key/value texts (#54, shared/attribute-metadata.ts). */
  metadata?: AttributeMetadataEntry[];
  /** On a Number: the lowest and highest value it may take; formulas use `value` (shared/attribute-range.ts). */
  range?: AttributeRange;
  /** The metamodel's list it has a value for each entry of, by id; `values` then holds them by the entry's id, in place of `value` (shared/value-lists.ts). */
  per?: string;
  values?: Record<string, string>;
  /** On a Check: the relationship that leads to the elements it is read on (shared/requirement-check.ts). */
  checks?: CheckRelationship;
  inheritedFrom?: {
    nodeId: string;
    attrId: string;
  };
  /** On an attribute read from another tool's Ecore file: its data type there, such as EInt (shared/ecore-types.ts). */
  ecoreType?: string;
  /** On a type: no two elements of the type may share a value; Validate checks it (#190). */
  unique?: boolean;
}

export interface NodeData {
  label?: string;
  description?: string;
  attributes?: NodeAttribute[];
  type?: string;
  typeId?: string;
  icon?: string;
  color?: string;
  inheritStyle?: boolean;
  /** On a metamodel type: models use the types that specialize it, never it directly. */
  abstract?: boolean;
  /** In a pattern: an element that is usually there already; inserting can bind an existing element to it. */
  slot?: { label?: string };
  /** In a pattern: one element per model, linked from every insert (catalog content). */
  shared?: boolean;
  /** On a metamodel type: patterns its elements bring along. */
  companions?: { patternId: number; diagram?: string }[];
  isDraft?: boolean;
  /**
   * Legacy concern-rule payload. The node-level rule editor was retired in
   * favour of the view-scoped Model Rules workspace; this is always written as
   * `undefined` so stale blobs are stripped from persisted node data on save.
   */
  rule?: undefined;
  ruleAccentColor?: string;
  ruleEmphasis?: NodeRuleEmphasis;
  ruleStateLabel?: string;
  modelRuleTags?: Array<{ label: string; color?: string; ruleName: string; origin?: "meta" | "instance" | "model" }>;
  [key: string]: unknown;
}

/** Relationship data in the editor; the stored form is `RelationshipData` (shared/relationships.ts). */
export interface CustomEdgeData {
  // Keep this open for relationships created by older/custom metamodels.
  // Known magic relationship types are described in shared/metamodel-setup.
  edgeType: MagicRelationType | (string & {});
  label?: string;
  multiplicity?: string;
  /** Role names of the source and target ends. */
  sourceRole?: string;
  targetRole?: string;
  variability?: "mandatory" | "optional";
  description?: string;
  strokeWidth?: number;
  strokeColor?: string;
  lineStyle?: "solid" | "dashed" | "dotted";
  sourceArrow?: "none" | "arrow" | "arrowclosed";
  targetArrow?: "none" | "arrow" | "arrowclosed";
  pathType?: "default" | "straight" | "step" | "smoothstep";
  animated?: boolean;
  sourceAnchor?: EdgeAnchor;
  targetAnchor?: EdgeAnchor;
  /** The right-angled line Auto layout drew (see shared/edge-route.ts). */
  route?: EdgeRoute;
  /** In a model: the metamodel relationship it was made from (that relationship's id). */
  relationId?: string;
  /** In a metamodel: how it and the models' relationships made from it are drawn. On a model's line for display only. */
  notation?: LineNotation;
  /** For display only: the metamodel leaves the name off the line until it is pointed at or selected. */
  nameHidden?: boolean;
  /** For display only: the metamodel says what it can be, so its kind is not switched on the line. */
  kindFixed?: boolean;
  /** The relationship's attributes: definitions in a metamodel, values in a model. */
  attributes?: NodeAttribute[];
  [key: string]: unknown;
}

/** Canonical React Flow types used by the diagram editor. */
export type DiagramNode = Node<NodeData> & {
  /** On a part: this diagram draws its interfaces as elements of their own (shared/interfaces.ts). */
  unfolded?: boolean;
};
export type DiagramEdge = Edge<
  CustomEdgeData,
  CustomEdgeData["edgeType"]
>;
