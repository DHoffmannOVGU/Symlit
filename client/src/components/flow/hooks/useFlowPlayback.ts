import { useToast } from "@/hooks/use-toast";
import { isTypeLevelRelationType } from "@shared/metamodel-setup";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { CustomEdgeData } from "../edges/CustomEdges";
import type { NodeData } from "../types";
import {
  computeFlowRun,
  durationOf,
  flowLinksOf,
  FLOW_MAX_RUNS_PER_ELEMENT,
  type FlowElement,
  type FlowElementKind,
  type FlowLink,
  type FlowRun,
} from "../utils/flow-schedule";

/**
 * Flow mode playback: mark a start and an end element, then step or play
 * through the run that `computeFlowRun` works out. A step is a moment when
 * something starts or finishes; `flowCurrentTick` counts steps from 1.
 */
export function useFlowPlayback() {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const selectedNodeId = useDiagramStore((state) => state.selectedNodeId);
  const setNodes = useDiagramStore((state) => state.setNodes);
  const { isFlowMode, availablePartDefNodes } = useDiagramModel();
  const { toast } = useToast();
  const [isFlowRunning, setIsFlowRunning] = useState(false);
  const [flowCompleted, setFlowCompleted] = useState(false);
  const [flowRun, setFlowRun] = useState<FlowRun | null>(null);
  const [flowCurrentTick, setFlowCurrentTick] = useState(0);

  const flowMaxTick = flowRun ? flowRun.steps.length : null;
  const flowCurrentTime =
    flowRun && flowCurrentTick > 0 ? flowRun.steps[Math.min(flowCurrentTick, flowRun.steps.length) - 1] ?? null : null;

  const resetFlowPlayback = useCallback(() => {
    setIsFlowRunning(false);
    setFlowCompleted(false);
    setFlowRun(null);
    setFlowCurrentTick(0);
  }, []);

  const kindByTypeId = useMemo(
    () => new Map(availablePartDefNodes.map((typeNode) => [typeNode.id, typeNode.type])),
    [availablePartDefNodes],
  );

  /** The diagram as flow mode sees it: every element with its kind and duration, and the flows. */
  const flowGraph = useMemo(() => {
    const elements: FlowElement[] = nodes.map((node) => {
      const data = node.data as NodeData | undefined;
      const nodeType = (data?.typeId && kindByTypeId.get(data.typeId)) || node.type;
      const kind: FlowElementKind =
        nodeType === "actiondef" || data?.type === "Behavior" || data?.type === "Action"
          ? "behavior"
          : nodeType === "eventdef" || data?.type === "Event"
            ? "event"
            : "object";
      return { id: node.id, kind, duration: durationOf(data?.attributes) };
    });
    const candidates: FlowLink[] = [];
    edges.forEach((edge) => {
      const edgeData = edge.data as CustomEdgeData | undefined;
      const edgeType = (edge.type as CustomEdgeData["edgeType"] | undefined) || edgeData?.edgeType;
      if (isTypeLevelRelationType(edgeType)) return;
      candidates.push({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        info: edgeData?.flowType === "informationflow",
      });
    });
    const links = flowLinksOf(elements, candidates);
    const signature = JSON.stringify([
      elements.map((element) => [element.id, element.kind, element.duration ?? null]),
      links.map((link) => [link.source, link.target, Boolean(link.info)]),
    ]);
    return { elements, links, linkIds: new Set(links.map((link) => link.id as string)), signature };
  }, [edges, kindByTypeId, nodes]);

  // A changed flow (a new relationship, another duration) makes the run out of date.
  const flowSignature = flowGraph.signature;
  useEffect(() => {
    resetFlowPlayback();
  }, [flowSignature, resetFlowPlayback]);

  const flowStartNodeId = useMemo(
    () => nodes.find((node) => node.data?.flowStart)?.id ?? null,
    [nodes],
  );
  const flowEndNodeId = useMemo(
    () => nodes.find((node) => node.data?.flowEnd)?.id ?? null,
    [nodes],
  );
  const labelOf = useCallback(
    (id: string | null) => {
      if (!id) return "";
      const node = nodes.find((candidate) => candidate.id === id);
      return (node?.data?.label as string | undefined) ?? id;
    },
    [nodes],
  );
  const flowStartLabel = useMemo(() => labelOf(flowStartNodeId), [flowStartNodeId, labelOf]);
  const flowEndLabel = useMemo(() => labelOf(flowEndNodeId), [flowEndNodeId, labelOf]);

  useEffect(() => {
    if (!isFlowMode && isFlowRunning) {
      setIsFlowRunning(false);
      return;
    }
    if (!isFlowRunning) return;
    if (!flowStartNodeId || !flowEndNodeId) {
      setIsFlowRunning(false);
    }
  }, [flowEndNodeId, flowStartNodeId, isFlowMode, isFlowRunning]);

  useEffect(() => {
    if (!isFlowMode) {
      resetFlowPlayback();
      return;
    }
    if (!isFlowRunning || flowMaxTick === null) return;

    const interval = window.setInterval(() => {
      setFlowCurrentTick((prev) => {
        const next = prev + 1;
        if (next >= flowMaxTick) {
          window.clearInterval(interval);
          setIsFlowRunning(false);
          setFlowCompleted(true);
          return flowMaxTick;
        }
        return next;
      });
    }, 800);

    return () => window.clearInterval(interval);
  }, [flowMaxTick, isFlowMode, isFlowRunning, resetFlowPlayback]);

  const ensureFlowRun = useCallback((): FlowRun | null => {
    if (!flowStartNodeId || !flowEndNodeId) return null;
    if (flowRun) return flowRun;

    const result = computeFlowRun(flowGraph.elements, flowGraph.links, flowStartNodeId, flowEndNodeId);
    if (result.endTime === null) {
      toast({
        title: "End element unreachable",
        description:
          "No flow leads from the start to the end. Flow mode follows relationships with a Behavior or Event at one end.",
      });
      return null;
    }
    if (result.limitHit) {
      toast({
        title: "Flow stopped at the loop limit",
        description: `An element ran ${FLOW_MAX_RUNS_PER_ELEMENT} times; the run stops there.`,
      });
    }

    setFlowRun(result);
    return result;
  }, [flowEndNodeId, flowGraph, flowRun, flowStartNodeId, toast]);

  const markElement = useCallback(
    (mark: "flowStart" | "flowEnd") => {
      if (!isFlowMode || !selectedNodeId) return;
      const other = mark === "flowStart" ? "flowEnd" : "flowStart";
      const selected = nodes.find((node) => node.id === selectedNodeId);
      if (selected?.data?.[other]) {
        toast({
          title: "Start and end must be different",
          description: `Choose a different element for the flow ${mark === "flowStart" ? "start" : "end"}.`,
        });
        return;
      }
      setNodes((current) =>
        current.map((node) => {
          const data = node.data ?? {};
          if (node.id === selectedNodeId) {
            return data[mark] ? node : { ...node, data: { ...data, [mark]: true } };
          }
          return data[mark] ? { ...node, data: { ...data, [mark]: false } } : node;
        }),
      );
      resetFlowPlayback();
    },
    [isFlowMode, nodes, resetFlowPlayback, selectedNodeId, setNodes, toast],
  );
  const handleSetFlowStart = useCallback(() => markElement("flowStart"), [markElement]);
  const handleSetFlowEnd = useCallback(() => markElement("flowEnd"), [markElement]);

  const handlePlayFlow = useCallback(() => {
    if (!isFlowMode || !flowStartNodeId || !flowEndNodeId) return;

    const result = ensureFlowRun();
    if (!result) return;

    const maxTick = result.steps.length;
    const startingTick = flowCurrentTick > 0 && flowCurrentTick < maxTick ? flowCurrentTick : 1;
    setFlowCurrentTick(startingTick);
    if (startingTick >= maxTick) {
      setIsFlowRunning(false);
      setFlowCompleted(true);
      return;
    }

    setFlowCompleted(false);
    setIsFlowRunning(true);
  }, [ensureFlowRun, flowCurrentTick, flowEndNodeId, flowStartNodeId, isFlowMode]);

  const handleStopFlow = useCallback(() => {
    setIsFlowRunning(false);
  }, []);

  const handleStepForward = useCallback(() => {
    if (!isFlowMode || isFlowRunning) return;
    const result = ensureFlowRun();
    if (!result) return;

    const maxTick = result.steps.length;
    setFlowCurrentTick((prev) => {
      const next = Math.min(prev > 0 ? prev + 1 : 1, maxTick);
      setFlowCompleted(next >= maxTick);
      return next;
    });
  }, [ensureFlowRun, isFlowMode, isFlowRunning]);

  const handleStepBack = useCallback(() => {
    if (!isFlowMode || isFlowRunning) return;
    const result = ensureFlowRun();
    if (!result) return;

    const maxTick = result.steps.length;
    setFlowCurrentTick((prev) => {
      const next = Math.max(1, prev - 1);
      setFlowCompleted(next >= maxTick);
      return next;
    });
  }, [ensureFlowRun, isFlowMode, isFlowRunning]);

  const handleResetFlow = useCallback(() => {
    setNodes((current) =>
      current.map((node) => {
        const data = node.data ?? {};
        if (!data.flowStart && !data.flowEnd) return node;
        return { ...node, data: { ...data, flowStart: false, flowEnd: false } };
      }),
    );

    resetFlowPlayback();
  }, [resetFlowPlayback, setNodes]);

  return {
    flowCompleted,
    flowCurrentTick,
    flowCurrentTime,
    flowEndLabel,
    flowEndNodeId,
    flowEndTime: flowRun?.endTime ?? null,
    flowLinkIds: flowGraph.linkIds,
    flowMaxTick,
    flowRun,
    flowStartLabel,
    flowStartNodeId,
    handlePlayFlow,
    handleResetFlow,
    handleSetFlowEnd,
    handleSetFlowStart,
    handleStepBack,
    handleStepForward,
    handleStopFlow,
    isFlowRunning,
  };
}
