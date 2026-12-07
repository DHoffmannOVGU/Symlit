import type { ModelRule } from "../contracts";
import type { ProjectFileInput } from "../project-file";

/*
 * Large project files for measuring how Symlit copes with big models
 * (script/perf-large-model.ts, e2e/large-model.spec.ts). Deterministic: the
 * same size always gives the same file, so timings can be compared.
 *
 * The metamodel is a small systems-engineering vocabulary; the model has
 * `elements` elements spread over a hierarchy of systems and components,
 * with functions, requirements and hazards around them. Every element has a
 * handful of attributes, components a Derived Formula, systems Related
 * Formulas, and the diagrams carry model rules (attribute checks and rules
 * over related elements).
 */

export interface LargeModelSize {
  /** Elements in the model (all shown in the "Everything" diagram). */
  elements: number;
  /** Extra diagrams that each show a slice of the elements. */
  areaDiagrams?: number;
}

const META_ID = 9001;
const MODEL_ID = 9002;

const attribute = (id: string, name: string, type: string, value: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type,
  value,
  unit: "",
  description: "",
  ...extra,
});

type TypeDef = { key: string; label: string; kind: string; builtIn: string; color: string; icon: string };

const TYPES: TypeDef[] = [
  { key: "system", label: "System", kind: "partdef", builtIn: "Object", color: "#2563eb", icon: "Boxes" },
  { key: "component", label: "Component", kind: "partdef", builtIn: "Object", color: "#0891b2", icon: "Box" },
  { key: "function", label: "Function", kind: "actiondef", builtIn: "Behavior", color: "#16a34a", icon: "Zap" },
  { key: "requirement", label: "Requirement", kind: "requirementdef", builtIn: "Need", color: "#ca8a04", icon: "ClipboardCheck" },
  { key: "hazard", label: "Hazard", kind: "concerndef", builtIn: "Concern", color: "#dc2626", icon: "Shield" },
];

const typeNodeId = (key: string) => `node_type_${key}`;
const typeId = (key: string) => `mm:${META_ID}:${typeNodeId(key)}`;

const RELATIONS = [
  { id: "edge_rel_system_component", source: "system", target: "component", label: "consists of", edgeType: "composition" },
  { id: "edge_rel_component_component", source: "component", target: "component", label: "consists of", edgeType: "composition" },
  { id: "edge_rel_component_function", source: "component", target: "function", label: "performs", edgeType: "association" },
  { id: "edge_rel_component_requirement", source: "component", target: "requirement", label: "satisfies", edgeType: "realization" },
  { id: "edge_rel_hazard_component", source: "hazard", target: "component", label: "threatens", edgeType: "dependency" },
];

const commonAttributes = (index: number) => [
  attribute("attr-mass", "mass", "number", String(1 + (index % 37))),
  attribute("attr-cost", "cost", "number", String(10 + ((index * 7) % 113))),
  attribute("attr-status", "status", "list", ["draft", "review", "released"][index % 3], { options: ["draft", "review", "released"] }),
  attribute("attr-owner", "owner", "string", `Team ${index % 12}`),
  attribute("attr-critical", "critical", "boolean", index % 5 === 0 ? "true" : "false"),
];

function typeAttributes(key: string, index: number) {
  switch (key) {
    case "system":
      return [
        ...commonAttributes(index),
        attribute("attr-total-mass", "total mass", "related", "", { formula: '[mass] + sum([mass] of "consists of")' }),
        attribute("attr-released-parts", "released parts", "related", "", {
          formula: 'count(of "consists of" where [status] = "released")',
        }),
      ];
    case "component":
      return [
        ...commonAttributes(index),
        attribute("attr-qty", "quantity", "number", String(1 + (index % 4))),
        attribute("attr-line-cost", "line cost", "derived", "", { formula: "[cost] * [quantity]" }),
        attribute("attr-sub-mass", "sub mass", "related", "", { formula: 'sum([mass] of "consists of")' }),
      ];
    case "hazard":
      return [attribute("attr-severity", "severity", "number", String(1 + (index % 10))), attribute("attr-owner", "owner", "string", "Safety")];
    default:
      return commonAttributes(index);
  }
}

/** The metamodel's type and relationship diagram. */
function metamodelView() {
  return {
    id: META_ID,
    name: "Types",
    nodes: TYPES.map((type, index) => ({
      id: typeNodeId(type.key),
      type: type.kind,
      position: { x: index * 320, y: 0 },
      data: {
        label: type.label,
        type: type.builtIn,
        color: type.color,
        icon: type.icon,
        attributes: typeAttributes(type.key, 0).map((attr) => ({ ...attr, value: "" })),
      },
      parentId: null,
    })),
    edges: RELATIONS.map((relation) => ({
      id: relation.id,
      source: typeNodeId(relation.source),
      target: typeNodeId(relation.target),
      edgeType: relation.edgeType,
      sourceHandle: "right",
      targetHandle: "left",
      data: { label: relation.label, edgeType: relation.edgeType },
    })),
  };
}

const RULES: ModelRule[] = [
  { enabled: true, id: "rule-heavy", name: "Heavy component", targetType: "Component", expression: "[mass] > 30", outcome: { kind: "issue" as const, severity: "warning" as const, message: "Heavy" } },
  { enabled: true, id: "rule-expensive", name: "Expensive line", targetType: "Component", expression: "[line cost] > 300", outcome: { kind: "tag" as const, label: "expensive" } },
  { enabled: true, id: "rule-draft-critical", name: "Critical draft", targetType: "all", expression: '[critical] = "true" and [status] = "draft"', outcome: { kind: "issue" as const, severity: "error" as const, message: "Critical element still in draft" } },
  { enabled: true, id: "rule-unsatisfied", name: "No requirement", targetType: "Component", expression: 'count(of "satisfies") = 0', outcome: { kind: "issue" as const, severity: "warning" as const, message: "Satisfies no requirement" } },
  { enabled: true, id: "rule-threatened", name: "Threatened by severe hazard", targetType: "Component", expression: 'any of incoming "threatens" has [severity] > 7', outcome: { kind: "tag" as const, label: "at risk", color: "#dc2626" } },
  { enabled: true, id: "rule-system-mass", name: "System too heavy", targetType: "System", expression: "[total mass] > 500", outcome: { kind: "issue" as const, severity: "warning" as const, message: "System over mass budget" } },
  { enabled: true, id: "rule-owner", name: "No owner", targetType: "all", expression: "[owner] is not set", outcome: { kind: "issue" as const, severity: "warning" as const, message: "Owner missing" } },
  { enabled: true, id: "rule-released-children", name: "Released parts", targetType: "System", expression: "[released parts] >= 3", outcome: { kind: "tag" as const, label: "mature" } },
];

type Node = { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown>; parentId: null };
type Edge = { id: string; source: string; target: string; edgeType: string; sourceHandle: string; targetHandle: string; data: Record<string, unknown> };

/** A model project file with a metamodel, `size.elements` elements and their relationships. */
export function largeModelFile(size: LargeModelSize): ProjectFileInput {
  const total = Math.max(5, Math.floor(size.elements));
  // Shares of the element kinds.
  const counts = {
    system: Math.max(1, Math.round(total * 0.04)),
    function: Math.max(1, Math.round(total * 0.16)),
    requirement: Math.max(1, Math.round(total * 0.16)),
    hazard: Math.max(1, Math.round(total * 0.08)),
    component: 0,
  };
  counts.component = Math.max(1, total - counts.system - counts.function - counts.requirement - counts.hazard);

  const nodes: Node[] = [];
  const ids: Record<string, string[]> = { system: [], component: [], function: [], requirement: [], hazard: [] };
  const columns = Math.ceil(Math.sqrt(total));
  let placed = 0;
  for (const type of TYPES) {
    for (let i = 0; i < counts[type.key as keyof typeof counts]; i += 1) {
      const id = `node_${type.key}_${i}`;
      ids[type.key].push(id);
      nodes.push({
        id,
        type: "part",
        position: { x: (placed % columns) * 280, y: Math.floor(placed / columns) * 180 },
        data: {
          label: `${type.label} ${i + 1}`,
          type: type.label,
          typeId: typeId(type.key),
          color: type.color,
          icon: type.icon,
          inheritStyle: true,
          description: `${type.label} number ${i + 1} of the large test model.`,
          attributes: typeAttributes(type.key, placed),
        },
        parentId: null,
      });
      placed += 1;
    }
  }

  const edges: Edge[] = [];
  const edge = (relation: (typeof RELATIONS)[number], source: string, target: string) =>
    edges.push({
      id: `edge_${edges.length}`,
      source,
      target,
      edgeType: relation.edgeType,
      sourceHandle: "right",
      targetHandle: "left",
      data: { label: relation.label, edgeType: relation.edgeType },
    });
  const [sysComp, compComp, compFn, compReq, hazComp] = RELATIONS;
  const components = ids.component;
  // A tree: the first components belong to systems, the rest to earlier components.
  components.forEach((component, i) => {
    if (i < ids.system.length * 3) edge(sysComp, ids.system[i % ids.system.length], component);
    else edge(compComp, components[Math.floor((i - 1) / 3)], component);
    edge(compFn, component, ids.function[i % ids.function.length]);
    if (i % 4 !== 0) edge(compReq, component, ids.requirement[i % ids.requirement.length]);
  });
  ids.hazard.forEach((hazard, i) => {
    edge(hazComp, hazard, components[(i * 5) % components.length]);
    edge(hazComp, hazard, components[(i * 11 + 3) % components.length]);
  });

  const views = [{ id: MODEL_ID, name: "Everything", modelRules: RULES, nodes, edges }];
  const areas = size.areaDiagrams ?? 0;
  for (let area = 0; area < areas; area += 1) {
    const slice = new Set(nodes.filter((_, index) => index % areas === area).map((node) => node.id));
    views.push({
      id: MODEL_ID + 1 + area,
      name: `Area ${area + 1}`,
      modelRules: [],
      nodes: nodes.filter((node) => slice.has(node.id)),
      // Each relationship is drawn in one diagram only, so area diagrams have none of their own.
      edges: [],
    });
  }

  return {
    export: { version: 1 },
    project: {
      id: MODEL_ID,
      name: `Large model · ${total} elements`,
      projectType: "instance",
      referencedMetamodels: [META_ID],
    },
    views,
    patterns: [],
    referencedMetamodels: [
      {
        project: { id: META_ID, name: `Large model types · ${total}`, projectType: "metamodel", referencedMetamodels: [] },
        views: [metamodelView()],
      },
    ],
  };
}
