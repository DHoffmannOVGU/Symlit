import { newNodeId } from "@/lib/ids";
import { useCallback, useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import { PASTE_OFFSET, pastedRelationships, pasteShift, relationshipsBetween } from "../utils/copied-relationships";
import type { CopiedNodeSnapshot } from "./diagramCanvasTypes";
import type {
  DiagramEdge,
  DiagramNode as Node,
} from "../types";

interface UseDiagramClipboardArgs {
  nodes: Node[];
  edges: DiagramEdge[];
  selectedNodes: Node[];
  setNodes: (updater: (current: Node[]) => Node[]) => void;
  setEdges: (updater: (current: DiagramEdge[]) => DiagramEdge[]) => void;
  setSelectedNodeId: (id: string | null) => void;
  setSelectedEdgeId: (id: string | null) => void;
  takeSnapshot: (nodes: Node[], edges: DiagramEdge[]) => void;
}

interface CopiedSelection {
  nodes: CopiedNodeSnapshot[];
  relationships: ReturnType<typeof relationshipsBetween>;
}

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tagName = target.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || tagName === "select";
};

/**
 * Copy, paste and duplicate for canvas selections (the elements and the
 * relationships between them): the global Ctrl/Cmd+C, V and D
 * keyboard listener. Snapshots are kept in a ref local to the
 * hook so paste survives re-renders and unmounts of the host component.
 */
export function useDiagramClipboard({
  nodes,
  edges,
  selectedNodes,
  setNodes,
  setEdges,
  setSelectedNodeId,
  setSelectedEdgeId,
  takeSnapshot,
}: UseDiagramClipboardArgs): void {
  const { toast } = useToast();
  const copiedRef = useRef<CopiedSelection | null>(null);

  const copySelection = useCallback((): CopiedSelection | null => {
    if (selectedNodes.length === 0) return null;

    const copiedNodes = selectedNodes.map((node): CopiedNodeSnapshot => {
      const sourceData = (node.data ?? {}) as Record<string, unknown>;
      const attributes = Array.isArray(sourceData.attributes)
        ? sourceData.attributes.map((attr) => ({
            ...(attr as Record<string, unknown>),
            options: Array.isArray((attr as { options?: unknown }).options)
              ? [...((attr as { options?: string[] }).options ?? [])]
              : undefined,
          }))
        : sourceData.attributes;

      return {
        id: node.id,
        type: node.type,
        position: { ...node.position },
        data: { ...sourceData, attributes } as Record<string, unknown>,
        className: node.className,
        style: node.style ? { ...node.style } : undefined,
        width: node.width,
        height: node.height,
        parentId: node.parentId,
      };
    });

    return {
      nodes: copiedNodes,
      relationships: relationshipsBetween(edges, new Set(selectedNodes.map((node) => node.id))),
    };
  }, [edges, selectedNodes]);

  const paste = useCallback(({ nodes: copiedNodes, relationships }: CopiedSelection) => {
    const copiedIdSet = new Set(copiedNodes.map((node) => node.id));
    const idMap = new Map(
      copiedNodes.map((node) => [
        node.id,
        newNodeId(),
      ]),
    );
    const shift = pasteShift(copiedNodes, nodes);
    const nextNodes = copiedNodes.map((node) => {
      const sourceData = node.data ?? {};
      const baseLabel =
        typeof sourceData.label === "string" ? sourceData.label : "Untitled";
      const nextId = idMap.get(node.id) ?? newNodeId();
      const nextParentId =
        node.parentId && copiedIdSet.has(node.parentId)
          ? (idMap.get(node.parentId) ?? node.parentId)
          : node.parentId;
      const offset = node.parentId && copiedIdSet.has(node.parentId) ? PASTE_OFFSET : shift;

      return {
        id: nextId,
        type: node.type,
        position: {
          x: node.position.x + offset,
          y: node.position.y + offset,
        },
        ...(nextParentId
          ? { parentId: nextParentId, extent: "parent" as const }
          : {}),
        data: { ...sourceData, label: `${baseLabel} (copy)` },
        className: node.className,
        style: node.style ? { ...node.style } : undefined,
        width: node.width,
        height: node.height,
        selected: true,
      };
    });

    takeSnapshot(nodes, edges);
    setNodes((current) => [
      ...current.map((node) => ({ ...node, selected: false })),
      ...nextNodes,
    ]);
    const { between, leadingOut } = relationships;
    const nextEdges = pastedRelationships(between, copiedNodes, idMap, shift);
    if (nextEdges.length > 0) setEdges((current) => [...current, ...nextEdges]);
    if (leadingOut > 0) {
      toast({
        title: leadingOut === 1 ? "1 relationship was not copied" : `${leadingOut} relationships were not copied`,
        description: "Only relationships between the copied elements are pasted, not those that lead to other elements.",
      });
    }
    setSelectedEdgeId(null);
    setSelectedNodeId(nextNodes[0]?.id ?? null);
  }, [
    edges,
    nodes,
    setEdges,
    setNodes,
    setSelectedEdgeId,
    setSelectedNodeId,
    takeSnapshot,
    toast,
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "c") {
        const copied = copySelection();
        if (!copied) return;
        copiedRef.current = copied;
        event.preventDefault();
        return;
      }
      if (key === "v") {
        if (!copiedRef.current) return;
        event.preventDefault();
        paste(copiedRef.current);
        return;
      }
      // Duplicate (#507): what was copied before stays on the clipboard. In a dialog or a panel the
      // selection is behind it, and the browser keeps its shortcut.
      if (key === "d" && !event.shiftKey && !event.altKey) {
        if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')) return;
        const copied = copySelection();
        if (!copied) return;
        event.preventDefault();
        if (!event.repeat) paste(copied);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [copySelection, paste]);
}
