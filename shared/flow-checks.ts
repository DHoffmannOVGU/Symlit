/**
 * Flow diagrams: which elements and relationships make up the flow, and the
 * checks Validate runs on a diagram marked as a flow diagram.
 */
import { isTypeLevelRelationType } from "./metamodel-setup";
import { durationOf, flowLinksOf, type FlowElement, type FlowElementKind, type FlowLink } from "./flow-schedule";
import type { ValidationIssue } from "./model-validation";

export interface FlowGraphNode {
  id: string;
  type?: string;
  data?: { label?: unknown; typeId?: unknown; type?: unknown; attributes?: unknown } | null;
}

export interface FlowGraphEdge {
  id: string;
  source: string;
  target: string;
  edgeType?: string | null;
  data?: { flowType?: unknown; edgeType?: unknown } | null;
}

/** The node type (`actiondef`, `eventdef`, `partdef`, …) of each element type, by type id. */
export type NodeTypeByTypeId = ReadonlyMap<string, string | undefined>;

export function flowKindOf(node: FlowGraphNode, nodeTypeByTypeId: NodeTypeByTypeId): FlowElementKind {
  const data = node.data ?? {};
  const typeId = typeof data.typeId === "string" ? data.typeId : undefined;
  const nodeType = (typeId && nodeTypeByTypeId.get(typeId)) || node.type;
  if (nodeType === "actiondef" || data.type === "Behavior" || data.type === "Action") return "behavior";
  if (nodeType === "eventdef" || data.type === "Event") return "event";
  return "object";
}

type Attributes = Array<{ name?: string; value?: unknown }>;
const attributesOf = (node: FlowGraphNode): Attributes =>
  Array.isArray(node.data?.attributes) ? (node.data.attributes as Attributes) : [];

/** The diagram as flow mode sees it: each element's kind and duration, and the flows between them. */
export function flowGraphOf(nodes: FlowGraphNode[], edges: FlowGraphEdge[], nodeTypeByTypeId: NodeTypeByTypeId) {
  const elements: FlowElement[] = nodes.map((node) => ({
    id: node.id,
    kind: flowKindOf(node, nodeTypeByTypeId),
    duration: durationOf(attributesOf(node)),
  }));
  const candidates: FlowLink[] = [];
  for (const edge of edges) {
    const edgeType = edge.edgeType || (typeof edge.data?.edgeType === "string" ? edge.data.edgeType : undefined);
    if (isTypeLevelRelationType(edgeType)) continue;
    candidates.push({ id: edge.id, source: edge.source, target: edge.target, info: edge.data?.flowType === "informationflow" });
  }
  return { elements, links: flowLinksOf(elements, candidates) };
}

const labelOf = (node: FlowGraphNode) => (typeof node.data?.label === "string" && node.data.label.trim()) || node.id;
const quoted = (names: string[]) => names.map((name) => `"${name}"`).join(", ");

/**
 * What Validate reports on a flow diagram:
 * - a Behavior or Event with no flow to or from it;
 * - several places where the flow begins (a run starts from one);
 * - steps no start leads to (a loop that nothing enters);
 * - a step that flows to itself;
 * - a duration that is not a number, or is empty while other steps have one.
 */
export function flowIssues(nodes: FlowGraphNode[], edges: FlowGraphEdge[], nodeTypeByTypeId: NodeTypeByTypeId): ValidationIssue[] {
  const { elements, links } = flowGraphOf(nodes, edges, nodeTypeByTypeId);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const kindById = new Map(elements.map((element) => [element.id, element.kind]));
  const isStep = (id: string) => kindById.get(id) === "behavior" || kindById.get(id) === "event";
  const issues: ValidationIssue[] = [];

  const incoming = new Map<string, number>();
  const connected = new Set<string>();
  const next = new Map<string, string[]>();
  for (const link of links) {
    if (link.source === link.target) {
      if (isStep(link.source)) {
        issues.push({
          type: "edge",
          id: link.id!,
          message: `"${labelOf(nodeById.get(link.source)!)}" flows to itself; flow mode ignores this relationship.`,
          relatedNodeIds: [link.source],
        });
      }
      continue;
    }
    connected.add(link.source);
    connected.add(link.target);
    incoming.set(link.target, (incoming.get(link.target) ?? 0) + 1);
    next.set(link.source, [...(next.get(link.source) ?? []), link.target]);
  }

  const steps = elements.filter((element) => isStep(element.id));
  for (const step of steps) {
    if (connected.has(step.id)) continue;
    issues.push({
      type: "node",
      id: step.id,
      message: `"${labelOf(nodeById.get(step.id)!)}" is not part of the flow: no relationship leads to or from it.`,
    });
  }

  // Where the flow begins: elements on it that nothing leads to.
  const entries = elements.filter((element) => connected.has(element.id) && !incoming.has(element.id));
  const startSteps = entries.filter((element) => isStep(element.id));
  if (startSteps.length > 1) {
    const names = startSteps.map((step) => labelOf(nodeById.get(step.id)!));
    for (const step of startSteps) {
      issues.push({
        type: "node",
        id: step.id,
        message: `The flow begins in ${startSteps.length} places (${quoted(names)}). A run starts from one of them; the others run only where a flow reaches them.`,
        relatedNodeIds: startSteps.map((other) => other.id).filter((id) => id !== step.id),
      });
    }
  }

  // Steps that no entry leads to sit on a loop nothing enters.
  const reached = new Set<string>(entries.map((entry) => entry.id));
  const stack = [...reached];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const target of next.get(id) ?? []) {
      if (reached.has(target)) continue;
      reached.add(target);
      stack.push(target);
    }
  }
  for (const step of steps) {
    if (!connected.has(step.id) || reached.has(step.id)) continue;
    issues.push({
      type: "node",
      id: step.id,
      message: `No start leads to "${labelOf(nodeById.get(step.id)!)}": it is on a loop that nothing enters.`,
    });
  }

  // Durations: a text there is ignored, and an empty one beside timed steps makes the timing wrong.
  const timed = steps.some((step) => step.duration !== undefined);
  for (const step of steps) {
    const node = nodeById.get(step.id)!;
    const attribute = attributesOf(node).find((candidate) => candidate.name?.trim().toLowerCase() === "duration");
    if (!attribute || step.duration !== undefined) continue;
    const raw = String(attribute.value ?? "").trim();
    const fallback = step.kind === "behavior" ? "1" : "0";
    if (raw !== "") {
      issues.push({
        type: "node",
        id: step.id,
        message: `The duration of "${labelOf(node)}" is "${raw}", not a number of zero or more; flow mode takes ${fallback}.`,
      });
    } else if (timed && connected.has(step.id)) {
      issues.push({
        type: "node",
        id: step.id,
        message: `"${labelOf(node)}" has no duration while other steps have one; flow mode takes ${fallback}.`,
      });
    }
  }
  return issues;
}
