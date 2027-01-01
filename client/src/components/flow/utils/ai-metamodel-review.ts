import type {
  AiCurrentMetamodel,
  AiMetamodelNodeKind,
  AiMetamodelProposal,
} from "@shared/ai-metamodel";
import type { MagicRelationType } from "@shared/metamodel-setup";

export type AiProposalReviewStatus = "new" | "overlap" | "invalid";

export type AiProposalNodeReview = {
  itemId: string;
  status: AiProposalReviewStatus;
  warnings: string[];
};

export type AiProposalEdgeReview = {
  itemId: string;
  status: AiProposalReviewStatus;
  warnings: string[];
};

export type AiMetamodelProposalReview = {
  nodes: AiProposalNodeReview[];
  edges: AiProposalEdgeReview[];
  warnings: string[];
  defaultSelectedNodeIds: string[];
  defaultSelectedEdgeIndexes: number[];
};

const normalize = (value: string) => value.trim().toLocaleLowerCase();

const edgeKey = (
  source: string,
  target: string,
  relation: string,
) => `${source}::${target}::${relation}`;

const reviewStatus = (problems: string[], overlaps: boolean): AiProposalReviewStatus =>
  problems.length ? "invalid" : overlaps ? "overlap" : "new";

export function reviewAiMetamodelProposal(
  proposal: AiMetamodelProposal,
  currentModel: AiCurrentMetamodel,
  allowedNodeKinds: readonly AiMetamodelNodeKind[],
  allowedRelationTypes: readonly MagicRelationType[],
): AiMetamodelProposalReview {
  const currentNodeIds = new Set(currentModel.nodes.map((node) => node.id));
  const currentNodeNames = new Map(
    currentModel.nodes.map((node) => [
      `${normalize(node.name)}::${normalize(node.kind)}`,
      node,
    ]),
  );
  const proposedNodeIds = new Set<string>();
  const proposedNodeNames = new Set<string>();
  const allowedNodes = new Set(allowedNodeKinds);
  const allowedRelations = new Set(allowedRelationTypes);
  const warnings = [...(proposal.warnings ?? [])];

  const nodes: AiProposalNodeReview[] = proposal.nodes.map((node) => {
    // Problems make an item invalid; an overlap with the canvas only unchecks it.
    const problems: string[] = [];
    const nameKey = `${normalize(node.name)}::${normalize(node.kind)}`;

    if (!allowedNodes.has(node.kind)) {
      problems.push(`Type "${node.kind}" is not enabled in this metamodel.`);
    }
    if (proposedNodeIds.has(node.id)) {
      problems.push(`Duplicate proposal identifier "${node.id}".`);
    }
    if (currentNodeIds.has(node.id)) {
      problems.push(
        `Identifier "${node.id}" already exists in the current model.`,
      );
    }
    if (proposedNodeNames.has(nameKey)) {
      problems.push(`Another proposed element has the same name and type.`);
    }
    const existingMatch = currentNodeNames.get(nameKey);
    const overlap = existingMatch
      ? `Overlaps the existing "${existingMatch.name}" element.`
      : undefined;

    proposedNodeIds.add(node.id);
    proposedNodeNames.add(nameKey);
    return {
      itemId: node.id,
      status: reviewStatus(problems, Boolean(overlap)),
      warnings: overlap ? [...problems, overlap] : problems,
    };
  });

  const knownNodeIds = new Set(currentNodeIds);
  proposedNodeIds.forEach((id) => knownNodeIds.add(id));
  const existingEdges = new Set(
    currentModel.edges.map((edge) =>
      edgeKey(edge.source, edge.target, edge.relation),
    ),
  );
  const proposedEdges = new Set<string>();
  const edges: AiProposalEdgeReview[] = proposal.edges.map((edge, index) => {
    const problems: string[] = [];
    const relationKey = edgeKey(edge.source, edge.target, edge.relation);
    if (!allowedRelations.has(edge.relation)) {
      problems.push(
        `Relationship "${edge.relation}" is not enabled in this metamodel.`,
      );
    }
    if (!knownNodeIds.has(edge.source)) {
      problems.push(`Source "${edge.source}" is not in the current proposal or model.`);
    }
    if (!knownNodeIds.has(edge.target)) {
      problems.push(`Target "${edge.target}" is not in the current proposal or model.`);
    }
    if (edge.source === edge.target) {
      problems.push("A relationship cannot connect an element to itself.");
    }
    if (proposedEdges.has(relationKey)) {
      problems.push("Duplicate proposed relationship.");
    }
    const overlap = existingEdges.has(relationKey)
      ? "Overlaps an existing relationship."
      : undefined;

    proposedEdges.add(relationKey);
    return {
      itemId: `${index}`,
      status: reviewStatus(problems, Boolean(overlap)),
      warnings: overlap ? [...problems, overlap] : problems,
    };
  });

  for (const item of [...nodes, ...edges]) {
    warnings.push(...item.warnings);
  }

  return {
    nodes,
    edges,
    warnings: Array.from(new Set(warnings)),
    defaultSelectedNodeIds: nodes
      .filter((item) => item.status === "new")
      .map((item) => item.itemId),
    defaultSelectedEdgeIndexes: edges
      .flatMap((item, index) => item.status === "new" ? [index] : []),
  };
}

/**
 * What applying the checked items adds: a relationship only when both its ends
 * are on the canvas or checked too. The panel shows its checkboxes and its
 * count from this, so they say what Apply does.
 */
export function filterAiMetamodelProposal(
  proposal: AiMetamodelProposal,
  currentModel: AiCurrentMetamodel,
  selectedNodeIds: ReadonlySet<string>,
  selectedEdgeIndexes: ReadonlySet<number>,
): AiMetamodelProposal {
  const nodes = proposal.nodes.filter((node) => selectedNodeIds.has(node.id));
  const knownIds = new Set([
    ...currentModel.nodes.map((node) => node.id),
    ...nodes.map((node) => node.id),
  ]);
  const edges = proposal.edges.filter(
    (edge, index) =>
      selectedEdgeIndexes.has(index) &&
      knownIds.has(edge.source) &&
      knownIds.has(edge.target) &&
      edge.source !== edge.target,
  );
  return { ...proposal, nodes, edges };
}
