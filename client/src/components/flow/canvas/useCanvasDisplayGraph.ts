import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useMemo, useRef } from "react";
import type { DiagramEdge as Edge, DiagramNode as Node } from "../types";
import { shownElements, shownEnds } from "@shared/interfaces";
import { useFittingParts } from "../hooks/useConnections";
import { relationshipName } from "./relationship-name";
import { getEdgeMarkers, type CustomEdgeData } from "../edges/CustomEdges";
import { withDrawnLook, type RelationLook } from "../utils/line-look";
import { appliesRules, evaluateModelRuleResults } from "../rules/model-rules";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useNodeContent } from "../state/node-content";

export interface UseCanvasDisplayGraphParams {
  connectingFromNodeId: string | null;
  draggingNodeId: string | null;
  alwaysShowAccent: boolean;
  showNodeDescriptions: boolean;
  dragPreviewNode: Node | null;
  /** Zoomed far out in a large diagram: elements are drawn as plain boxes. */
  overview: boolean;
}

/** The element was resized by hand, so its text has to fit the box. */
const hasFixedSize = (node: { width?: number; height?: number; style?: unknown }) => {
  const style = (node.style ?? {}) as { width?: unknown; height?: unknown };
  return typeof node.height === "number" || typeof style.height === "number" ||
    typeof node.width === "number" || typeof style.width === "number";
};

export function useCanvasDisplayGraph({
  connectingFromNodeId,
  draggingNodeId,
  alwaysShowAccent,
  showNodeDescriptions,
  dragPreviewNode,
  overview,
}: UseCanvasDisplayGraphParams) {
  const allNodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const { folding, isExternalNode, projectType, activeModelRules, inheritedModelRuleIds, relationLooks, relationChoiceBetween } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  // Rules look at what the elements are, not where: moving or selecting one does not evaluate them again.
  const ruleNodes = useNodeContent(allNodes);
  // Interfaces folded into their part are not drawn, and their relationships end at the part.
  const nodes = useMemo(() => shownElements(allNodes, folding), [allNodes, folding]);
  const fitting = useFittingParts(connectingFromNodeId);
  // What a displayed element looks like follows from the element and these settings. Elements
  // that did not change keep their displayed copy, so React Flow re-renders only the ones that
  // did: dragging one element in a large diagram no longer re-renders all of them.
  const displayCache = useRef(new WeakMap<Node, { key: string; node: Node }>());
  const baseDisplayNodes = useMemo(() => {
    const selectedNodeCount = nodes.filter((node) => node.selected).length;
    const sharedKey = [
      selectedNodeCount === 1,
      alwaysShowAccent,
      showNodeDescriptions,
      overview,
    ].join("|");
    const cache = displayCache.current;
    return nodes.map((node) => {
      const key = `${sharedKey}|${node.id === connectingFromNodeId}|${node.id === draggingNodeId}|${isExternalNode(node.id)}|${fitting ? (fitting.get(node.id) ?? "-") : ""}`;
      const known = cache.get(node);
      if (known && known.key === key) return known.node;
      const full = displayNode(node);
      const displayed = overview ? { ...full, data: { ...full.data, overview: true } } : full;
      cache.set(node, { key, node: displayed });
      return displayed;
    });

    function displayNode(node: Node): Node {
      const nextNode =
        node.id === connectingFromNodeId
          ? {
              ...node,
              className: `${node.className ?? ""} is-connection-source`.trim(),
            }
          : node;
      const fits = fitting && node.id !== connectingFromNodeId ? (fitting.get(node.id) ?? null) : undefined;
      return {
        ...nextNode,
        ...(fits === undefined ? {} : { className: `${nextNode.className ?? ""} ${fits === null ? "is-connection-unfit" : "is-connection-fit"}`.trim() }),
        connectable: !isExternalNode(node.id),
        data: {
          ...nextNode.data,
          showActionToolbar: nextNode.selected && selectedNodeCount === 1,
          suppressActionToolbar: connectingFromNodeId === node.id || draggingNodeId === node.id,
          isReadOnly: isExternalNode(node.id),
          alwaysShowAccent,
          showDescription: showNodeDescriptions,
          hasFixedSize: hasFixedSize(node),
          ...(fits ? { connectionFit: fits } : {}),
        },
      };
    }
  }, [
    connectingFromNodeId,
    nodes,
    isExternalNode,
    alwaysShowAccent,
    showNodeDescriptions,
    draggingNodeId,
    fitting,
    overview,
  ]);

  const modelRuleResults = useMemo(
    () =>
      appliesRules(projectType)
        ? evaluateModelRuleResults(activeModelRules, ruleNodes, edges, ruleGraph)
        : [],
    [activeModelRules, edges, ruleNodes, projectType, ruleGraph],
  );
  const modelRuleViolations = useMemo(
    () => modelRuleResults.flatMap((result) => result.outcome.kind === "issue" ? [{ ...result, severity: result.outcome.severity }] : []),
    [modelRuleResults],
  );
  const modelRuleViolationByNodeId = useMemo(() => {
    const result = new Map<string, (typeof modelRuleViolations)[number]>();
    modelRuleViolations.forEach((violation) => {
      const existing = result.get(violation.nodeId);
      if (!existing || violation.severity === "error") result.set(violation.nodeId, violation);
    });
    return result;
  }, [modelRuleViolations]);
  const modelRuleTagsByNodeId = useMemo(() => {
    const result = new Map<string, Array<{ label: string; color?: string; ruleName: string; origin?: "meta" | "instance" | "model" }>>();
    modelRuleResults.forEach((match) => {
      if (match.outcome.kind !== "tag") return;
      const outcome = match.outcome;
      const tags = result.get(match.nodeId) ?? [];
      if (!tags.some((tag) => tag.label === outcome.label)) {
        tags.push({
          label: outcome.label,
          color: outcome.color,
          ruleName: match.ruleName,
          origin: inheritedModelRuleIds.has(match.ruleId) ? "meta" : projectType === "instance" ? "instance" : "model",
        });
      }
      result.set(match.nodeId, tags);
    });
    return result;
  }, [inheritedModelRuleIds, modelRuleResults, projectType]);

  const decoratedCache = useRef(
    new WeakMap<Node, { violation: unknown; tags: unknown; node: Node }>(),
  );
  const displayNodes = useMemo<Node[]>(
    () => {
      const cache = decoratedCache.current;
      const ruleDecoratedNodes: Node[] = baseDisplayNodes.map(
        (node): Node => {
          const violation = modelRuleViolationByNodeId.get(node.id);
          const tags = modelRuleTagsByNodeId.get(node.id);
          if (!violation && !tags?.length) return node;
          const known = cache.get(node);
          if (known && known.violation === violation && known.tags === tags) return known.node;
          const decorated = decorate(node, violation, tags);
          cache.set(node, { violation, tags, node: decorated });
          return decorated;
        },
      );
      return [
        ...ruleDecoratedNodes,
        ...(dragPreviewNode ? [dragPreviewNode] : []),
      ];

      function decorate(
        node: Node,
        violation: (typeof modelRuleViolations)[number] | undefined,
        tags: ReturnType<typeof modelRuleTagsByNodeId.get>,
      ): Node {
          const data = node.data;
          return {
            ...node,
            data: {
              ...data,
              modelRuleTags: tags,
              ...(violation ? {
                ruleAccentColor: violation.severity === "error" ? "#ef4444" : "#f59e0b",
                ruleEmphasis:
                  violation.severity === "error"
                    ? ("strong" as const)
                    : ("soft" as const),
                ruleStateLabel: violation.ruleName,
              } : {}),
            },
          };
      }
    },
    [
      baseDisplayNodes,
      modelRuleViolationByNodeId,
      modelRuleTagsByNodeId,
      dragPreviewNode,
    ],
  );

  // What a screen reader says for a relationship; React Flow's own text gives the ids of its ends.
  const relationshipNames = useMemo(() => {
    const names = new Map(ruleNodes.map((node) => [node.id, (node.data as { label?: string } | undefined)?.label?.trim()]));
    return new Map(edges.map((edge) => [edge.id, relationshipName(edge, names)]));
  }, [edges, ruleNodes]);
  const namedCache = useRef(new WeakMap<Edge, { name: string; look: RelationLook | undefined; kindFixed: boolean; ends: string; edge: Edge }>());

  // The metamodel's colour, thickness and notation, and whether it settles the kind, are added for display only.
  const displayEdges = useMemo(
    () => {
      const elements = new Map(ruleNodes.map((node) => [node.id, node]));
      return edges.flatMap((edge) => {
        const at = shownEnds(edge, folding);
        if (!at) return [];
        const ends = `${at.source}|${at.target}`;
        const name = relationshipNames.get(edge.id) ?? "Relationship";
        const known = namedCache.current.get(edge);
        const relationId = (edge.data as CustomEdgeData | undefined)?.relationId;
        const look = relationId ? relationLooks.get(relationId) : undefined;
        // Only a selected line has the button that switches its kind.
        const kindFixed = !!edge.selected && !relationChoiceBetween(elements.get(edge.source), elements.get(edge.target)).free;
        if (known?.name === name && known.look === look && known.kindFixed === kindFixed && known.ends === ends) return known.edge;
        const edgeData = (edge.data as CustomEdgeData | undefined) ?? {
          edgeType:
            (edge.type as CustomEdgeData["edgeType"] | undefined) ||
            "association",
        };
        const baseEdge =
          edgeData.edgeType === "aggregation"
            ? { ...edge, zIndex: Math.max(edge.zIndex ?? 0, 10) }
            : edge;
        const drawn = withDrawnLook(edgeData, look);
        const named: Edge = {
          ...baseEdge,
          ...at,
          ariaLabel: name,
          ...(drawn !== edgeData ? getEdgeMarkers(drawn) : {}),
        };
        if (kindFixed) named.data = { ...(named.data ?? edgeData), kindFixed };
        namedCache.current.set(edge, { name, look, kindFixed, ends, edge: named });
        return named;
      });
    },
    [edges, folding, relationChoiceBetween, relationLooks, relationshipNames, ruleNodes],
  );

  return {
    displayNodes,
    displayEdges,
  };
}
