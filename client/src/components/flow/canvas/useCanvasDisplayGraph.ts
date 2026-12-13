import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useMemo, useRef } from "react";
import type { DiagramNode as Node } from "../types";
import { type CustomEdgeData } from "../edges/CustomEdges";
import { evaluateModelRuleResults, supportsModelRules } from "../rules/model-rules";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useNodeContent } from "../state/node-content";
import { formatFlowTime, isActiveAt, type FlowRun } from "../utils/flow-schedule";

export interface UseCanvasDisplayGraphParams {
  connectingFromNodeId: string | null;
  draggingNodeId: string | null;
  alwaysShowAccent: boolean;
  showNodeDescriptions: boolean;
  flowCurrentTick: number;
  /** The run being played in flow mode, and the moment shown. */
  flowRun: FlowRun | null;
  flowCurrentTime: number | null;
  /** The relationships flow mode follows; the others fade. */
  flowLinkIds?: ReadonlySet<string>;
  isFlowRunning: boolean;
  flowCompleted: boolean;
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
  flowCurrentTick,
  flowRun,
  flowCurrentTime,
  flowLinkIds,
  isFlowRunning,
  flowCompleted,
  dragPreviewNode,
  overview,
}: UseCanvasDisplayGraphParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const { isFlowMode, isExternalNode, projectType, activeModelRules, inheritedModelRuleIds } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  // Rules look at what the elements are, not where: moving or selecting one does not evaluate them again.
  const ruleNodes = useNodeContent(nodes);
  // What a displayed element looks like follows from the element and these settings. Elements
  // that did not change keep their displayed copy, so React Flow re-renders only the ones that
  // did: dragging one element in a large diagram no longer re-renders all of them.
  const displayCache = useRef(new WeakMap<Node, { key: string; node: Node }>());
  // Elements on a flow; in flow mode the others fade.
  const flowNodeIds = useMemo(() => {
    if (!isFlowMode || !flowLinkIds) return null;
    const ids = new Set<string>();
    edges.forEach((edge) => {
      if (!flowLinkIds.has(edge.id)) return;
      ids.add(edge.source);
      ids.add(edge.target);
    });
    return ids;
  }, [edges, flowLinkIds, isFlowMode]);
  const baseDisplayNodes = useMemo(() => {
    const stripFlowTags = !isFlowMode;
    const selectedNodeCount = nodes.filter((node) => node.selected).length;
    const sharedKey = [
      stripFlowTags,
      selectedNodeCount === 1,
      alwaysShowAccent,
      showNodeDescriptions,
      overview,
      isFlowMode ? `${flowCurrentTick}|${isFlowRunning}|${flowCompleted}` : "",
    ].join("|");
    const cache = displayCache.current;
    return nodes.map((node) => {
      const key = `${sharedKey}|${node.id === connectingFromNodeId}|${node.id === draggingNodeId}|${isExternalNode(node.id)}|${isFlowMode ? `${flowNodeIds?.has(node.id) ?? true}|${(flowRun?.occurrences.get(node.id) ?? []).map((run) => run.start).join(",")}` : ""}`;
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
      const rawData = nextNode.data;
      const data = rawData;
      const isEditableNode = !isExternalNode(node.id);
      const isConnectableNode = isEditableNode;
      if (stripFlowTags) {
        if (
          !data?.flowStart &&
          !data?.flowEnd &&
          data?.flowTick === undefined &&
          data?.flowActive === undefined
        ) {
          return {
            ...nextNode,
            connectable: isConnectableNode,
            data: {
              ...data,
              showActionToolbar: nextNode.selected && selectedNodeCount === 1,
              suppressActionToolbar:
                connectingFromNodeId === node.id || draggingNodeId === node.id,
              isReadOnly: isExternalNode(node.id),
              alwaysShowAccent,
              showDescription: showNodeDescriptions,
              hasFixedSize: hasFixedSize(node),
            },
          };
        }
        return {
          ...nextNode,
          connectable: isConnectableNode,
          data: {
            ...data,
            showActionToolbar: nextNode.selected && selectedNodeCount === 1,
            suppressActionToolbar:
              connectingFromNodeId === node.id || draggingNodeId === node.id,
            isReadOnly: isExternalNode(node.id),
            flowStart: false,
            flowEnd: false,
            flowTick: undefined,
            flowActive: false,
            alwaysShowAccent,
            showDescription: showNodeDescriptions,
              hasFixedSize: hasFixedSize(node),
          },
        };
      }

      const runs = flowRun?.occurrences.get(nextNode.id) ?? [];
      const visibleTicks =
        flowCurrentTime !== null
          ? runs.filter((run) => run.start <= flowCurrentTime).map((run) => formatFlowTime(run.start))
          : [];
      const shouldShowTick = visibleTicks.length > 0;
      const isFlowActive = flowCurrentTime !== null && isActiveAt(runs, flowCurrentTime);
      const flowNode =
        flowNodeIds && !flowNodeIds.has(nextNode.id)
          ? { ...nextNode, className: `${nextNode.className ?? ""} flow-dim`.trim() }
          : nextNode;
      if (!data && !shouldShowTick) {
        return {
          ...flowNode,
          connectable: isConnectableNode,
        };
      }
      return {
        ...flowNode,
        connectable: isConnectableNode,
        data: {
          ...data,
          showActionToolbar: nextNode.selected && selectedNodeCount === 1,
          suppressActionToolbar:
            connectingFromNodeId === node.id || draggingNodeId === node.id,
          isReadOnly: isExternalNode(node.id),
          flowTick: shouldShowTick ? visibleTicks : undefined,
          flowActive: isFlowActive,
          alwaysShowAccent,
          showDescription: showNodeDescriptions,
              hasFixedSize: hasFixedSize(node),
        },
      };
    }
  }, [
    connectingFromNodeId,
    flowCompleted,
    flowCurrentTick,
    flowCurrentTime,
    flowRun,
    flowNodeIds,
    isFlowMode,
    isFlowRunning,
    nodes,
    isExternalNode,
    alwaysShowAccent,
    showNodeDescriptions,
    draggingNodeId,
    overview,
  ]);

  const modelRuleResults = useMemo(
    () =>
      supportsModelRules(projectType)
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

  const displayEdges = useMemo(
    () =>
      edges.map((edge) => {
        const edgeData = (edge.data as CustomEdgeData | undefined) ?? {
          edgeType:
            (edge.type as CustomEdgeData["edgeType"] | undefined) ||
            "association",
        };
        const baseEdge =
          edgeData.edgeType === "aggregation"
            ? { ...edge, zIndex: Math.max(edge.zIndex ?? 0, 10) }
            : edge;
        if (!isFlowMode || !flowLinkIds) return baseEdge;
        // Flow mode: relationships the run does not follow fade; the one feeding a running element moves.
        if (!flowLinkIds.has(edge.id)) {
          return { ...baseEdge, className: `${baseEdge.className ?? ""} flow-dim`.trim() };
        }
        const feeding =
          flowCurrentTime !== null &&
          isActiveAt(flowRun?.occurrences.get(edge.target), flowCurrentTime) &&
          (flowRun?.occurrences.get(edge.source) ?? []).some((run) => run.start <= flowCurrentTime);
        return feeding ? { ...baseEdge, animated: true, className: `${baseEdge.className ?? ""} flow-active`.trim() } : baseEdge;
      }),
    [edges, flowCurrentTime, flowLinkIds, flowRun, isFlowMode],
  );

  return {
    displayNodes,
    displayEdges,
  };
}
