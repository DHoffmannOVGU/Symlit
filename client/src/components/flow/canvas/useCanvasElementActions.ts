import { useDiagramModel } from "../state/DiagramModelProvider";
import { readCorrespondences, readRelationCorrespondences, swapCorrespondences, swapRelationCorrespondences } from "@shared/equivalence";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { newNodeId } from "@/lib/ids";
import { magicNodeTypeCatalog, magicNodeTypeNamed } from "@shared/metamodel-setup";
import { elementKindStyle, isElementKind } from "../nodes/element-kinds";
import { applyTypeStyle, matchesTypeStyle, pickElementStyle, withElementStyle } from "@shared/element-style";
import { useCallback, useMemo } from "react";
import type { DiagramNode as Node, NodeData } from "../types";
import { getEdgeSemanticDefaults, getEdgeMarkers, type CustomEdgeData } from "../edges/CustomEdges";
import { metaRelationIdOf } from "@shared/related-formula";
import { attributesForRelationChange } from "@/lib/type-attributes";
import { allowedRelations, relationAfterReverse, typeIdOf } from "../utils/relationship-defaults";
import { theRelationship } from "./relationship-name";
import { withFoldedInterfaces } from "@shared/interfaces";
import { pastedRelationships, relationshipsBetween } from "../utils/copied-relationships";
import { useDiagramClipboard } from "./useDiagramClipboard";

export interface UseCanvasElementActionsParams {
  selectedNodes: Node[];
}


export function useCanvasElementActions({
  selectedNodes,
}: UseCanvasElementActionsParams) {
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const setSelectedNodeId = useDiagramStore((state) => state.setSelectedNodeId);
  const setSelectedEdgeId = useDiagramStore((state) => state.setSelectedEdgeId);
  const requestDelete = useDiagramStore((state) => state.requestDelete);
  const { folding, isExternalNode, partDefStyleById, partTypeOptions, projectType, edgeTypeCycle, relationEdges, typeMetaById, fitMap } = useDiagramModel();
  /**
   * Instance elements that match their type take the type's whole style;
   * the others keep exactly the style they were saved with.
   */
  const withStyleForSave = useCallback(
    (nodeType: string | undefined, data: NodeData): NodeData => {
      if (nodeType !== "part") return data;
      const typeStyle = data.typeId ? partDefStyleById.get(data.typeId) : undefined;
      if (typeStyle && matchesTypeStyle(data)) return applyTypeStyle(data, typeStyle);
      return { ...withElementStyle(data, pickElementStyle(data)), inheritStyle: data.typeId ? false : data.inheritStyle };
    },
    [partDefStyleById],
  );
  /** Saves an element's data as one undo step; `snapshot: false` when the caller took that step already. */
  const handleSaveNodeData = useCallback(
    (nodeId: string, data: NodeData, { snapshot = true }: { snapshot?: boolean } = {}) => {
      if (isExternalNode(nodeId)) return;
      if (snapshot) takeSnapshot(nodes, edges);
      // In a metamodel, an element given a built-in kind's name becomes an element of that kind
      // (it becomes an Object only when it was of another kind). In an instance model the name is
      // that of the element's type, which may well be called "Event": the element stays a part.
      const kind = projectType === "metamodel" ? magicNodeTypeNamed(data.type) : undefined;
      const defaultIcon = kind && kind !== "partdef" ? elementKindStyle(kind).icon : undefined;
      const nextNodes = nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              type: kind && (kind !== "partdef" || isElementKind(n.type)) ? kind : n.type,
              data: withStyleForSave(n.type, {
                ...n.data,
                ...data,
                ...(defaultIcon ? { icon: data.icon || defaultIcon } : {}),
              }),
            }
          : n,
      );
      setNodes(nextNodes);
    },
    [nodes, edges, setNodes, takeSnapshot, withStyleForSave, isExternalNode, projectType],
  );

  /** Saves a relationship's data as one undo step; `snapshot: false` when the caller took that step already. */
  const handleSaveEdgeData = useCallback(
    (edgeId: string, data: CustomEdgeData, { snapshot = true }: { snapshot?: boolean } = {}) => {
      if (snapshot) takeSnapshot(nodes, edges);
      const nextEdges = edges.map((e) =>
        e.id === edgeId
          ? (() => {
              const existingData = (e.data as CustomEdgeData | undefined) ?? {
                edgeType:
                  (e.type as CustomEdgeData["edgeType"] | undefined) ||
                  "association",
              };
              const {
                data: normalizedData,
                markerStart,
                markerEnd,
              } = getEdgeMarkers({
                ...existingData,
                ...(data.edgeType &&
                data.edgeType !== existingData.edgeType
                  ? getEdgeSemanticDefaults(data.edgeType)
                  : {}),
                ...data,
              });
              return {
                ...e,
                type: normalizedData.edgeType,
                data: normalizedData,
                markerStart,
                markerEnd,
              };
            })()
          : e,
      );
      setEdges(nextEdges);
    },
    [nodes, edges, setEdges, takeSnapshot],
  );

  const metamodelNodeTypeOptions = useMemo(
    () => magicNodeTypeCatalog.map((kind) => ({ value: kind.label, label: kind.label })),
    [],
  );

  const instanceNodeTypeOptions = useMemo(
    () =>
      partTypeOptions.map((option) => ({
        value: option.id,
        label: option.label,
      })),
    [partTypeOptions],
  );

  const handleInlineNodeFieldChange = useCallback(
    (nodeId: string, field: "name" | "description" | "type", value: string) => {
      const node = nodes.find((candidate) => candidate.id === nodeId);
      if (!node) return;
      if (isExternalNode(nodeId)) return;

      const existingData = (node.data) ?? {
        label: "",
        type: node.type || "Object",
      };

      if (field === "type") {
        if (projectType === "instance") {
          if (value === "untyped") {
            handleSaveNodeData(nodeId, {
              ...existingData,
              type: existingData.type || "Object",
              typeId: undefined,
              inheritStyle: false,
            });
            return;
          }
          const selectedOption = partTypeOptions.find(
            (option) => option.id === value,
          );
          if (!selectedOption) return;
          handleSaveNodeData(nodeId, {
            ...existingData,
            type: selectedOption.label,
            typeId: selectedOption.id,
            inheritStyle: true,
          });
          return;
        }

        handleSaveNodeData(nodeId, {
          ...existingData,
          type: value,
        });
        return;
      }

      // Text is typed: the table takes one undo step per edit, not one per keystroke.
      handleSaveNodeData(
        nodeId,
        {
          ...existingData,
          ...(field === "name"
            ? { label: value }
            : { description: value || undefined }),
        },
        { snapshot: false },
      );
    },
    [nodes, partTypeOptions, projectType, handleSaveNodeData, isExternalNode],
  );

  const handleInlineEdgeFieldChange = useCallback(
    (edgeId: string, field: "name" | "description" | "type", value: string) => {
      const edge = edges.find((candidate) => candidate.id === edgeId);
      if (!edge) return;

      const existingData = (edge.data as CustomEdgeData | undefined) ?? {
        edgeType:
          (edge.type as CustomEdgeData["edgeType"] | undefined) ||
          "association",
      };

      // Typed text: the table takes one undo step per edit (see above); a new kind is one step.
      handleSaveEdgeData(
        edgeId,
        {
          ...existingData,
          ...(field === "name"
            ? // Another name or kind: no longer the metamodel relationship it was made from.
              { label: value || undefined, relationId: undefined }
            : field === "description"
              ? { description: value || undefined }
              : { edgeType: value as CustomEdgeData["edgeType"], relationId: undefined }),
        },
        { snapshot: field === "type" },
      );
    },
    [edges, handleSaveEdgeData],
  );

  const handleCopyNode = useCallback(
    (nodeId: string) => {
      const sourceNode = nodes.find((node) => node.id === nodeId);
      if (!sourceNode) return;

      const sourceData = sourceNode.data;
      const baseLabel = sourceData.label ?? "Untitled";
      const attributes = sourceData.attributes
        ? sourceData.attributes.map((attr) => ({
            ...attr,
            options: attr.options ? [...attr.options] : undefined,
          }))
        : undefined;

      takeSnapshot(nodes, edges);
      const newNode: Node = {
        id: newNodeId(),
        type: sourceNode.type,
        position: {
          x: sourceNode.position.x + 40,
          y: sourceNode.position.y + 40,
        },
        data: {
          ...sourceData,
          label: `${baseLabel} (copy)`,
          attributes,
        },
        className: sourceNode.className,
        style: sourceNode.style ? { ...sourceNode.style } : undefined,
        width: sourceNode.width,
        height: sourceNode.height,
      };

      // Its interfaces that are folded into it are copied with it.
      const taken = withFoldedInterfaces([nodeId], folding);
      const copyOf = new Map(Array.from(taken, (id) => [id, id === nodeId ? newNode.id : newNodeId()]));
      const interfaces = nodes
        .filter((node) => node.id !== nodeId && taken.has(node.id))
        .map((node): Node => ({ ...node, id: copyOf.get(node.id)!, position: { x: node.position.x + 40, y: node.position.y + 40 }, data: { ...node.data }, selected: false }));
      setNodes((nds) => [
        ...nds.map((node) => ({ ...node, selected: false })),
        { ...newNode, selected: true },
        ...interfaces,
      ]);
      if (interfaces.length > 0) {
        const { between } = relationshipsBetween(edges, taken);
        setEdges((current) => [...current, ...pastedRelationships(between, nodes.filter((node) => taken.has(node.id)), copyOf, 40)]);
      }
      setSelectedNodeId(newNode.id);
    },
    [nodes, edges, folding, takeSnapshot, setEdges, setNodes, setSelectedNodeId],
  );

  useDiagramClipboard({
    nodes,
    edges,
    selectedNodes,
    folding,
    setNodes,
    setEdges,
    setSelectedNodeId,
    setSelectedEdgeId,
    takeSnapshot,
  });

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const target = nodes.find((n) => n.id === nodeId);
      const label =
        (target?.data as NodeData | undefined)?.label || "this element";
      requestDelete({ nodeIds: [nodeId], edgeIds: [], label });
    },
    [nodes, requestDelete],
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const target = edges.find((e) => e.id === edgeId);
      requestDelete({ nodeIds: [], edgeIds: [edgeId], label: target ? theRelationship(target, nodes) : "this relationship" });
    },
    [edges, nodes, requestDelete],
  );

  const handleToggleEdgeType = useCallback(
    (edgeId: string) => {
      const target = edges.find((edge) => edge.id === edgeId);
      if (!target) return;

      const currentData = (target.data as CustomEdgeData | undefined) ?? {
        edgeType:
          (target.type as CustomEdgeData["edgeType"] | undefined) ||
          "association",
      };
      const currentType = currentData.edgeType || "association";
      const currentIndex = edgeTypeCycle.indexOf(
        currentType as (typeof edgeTypeCycle)[number],
      );
      const nextType =
        edgeTypeCycle[
          currentIndex >= 0
            ? (currentIndex + 1) % edgeTypeCycle.length
            : 0
        ] ?? "association";

      handleSaveEdgeData(edgeId, {
        ...currentData,
        edgeType: nextType,
        relationId: nextType === currentType ? currentData.relationId : undefined,
        ...getEdgeSemanticDefaults(nextType),
        variability:
          nextType === "aggregation" || nextType === "composition"
            ? currentData.variability
            : undefined,
      });
    },
    [edgeTypeCycle, edges, handleSaveEdgeData],
  );

  const handleReverseEdgeDirection = useCallback(
    (edgeId: string) => {
      const target = edges.find((edge) => edge.id === edgeId);
      if (!target) return;

      const typeOf = (id: string) => typeIdOf(nodes.find((node) => node.id === id), typeMetaById);
      // The metamodel relationships that lead the new way (#500).
      const allowed = projectType === "instance" ? allowedRelations(typeOf(target.target), typeOf(target.source), fitMap, relationEdges) : [];

      takeSnapshot(nodes, edges);
      setEdges((current) =>
        current.map((edge) => {
          if (edge.id !== edgeId) return edge;
          const existingData = (edge.data as CustomEdgeData | undefined) ?? {
            edgeType:
              (edge.type as CustomEdgeData["edgeType"] | undefined) ||
              "association",
          };
          const relation = relationAfterReverse(existingData, allowed);
          const swappedDataInput: CustomEdgeData = {
            ...existingData,
            // The other way round, it is not the metamodel relationship it was made from.
            relationId: undefined,
            // The arrowhead stays with "target", so it moves to the other element (#499);
            // where a line ends on an element, and that element's role, stay with the element.
            sourceAnchor: existingData.targetAnchor,
            targetAnchor: existingData.sourceAnchor,
            sourceRole: existingData.targetRole,
            targetRole: existingData.sourceRole,
            // Same as: each attribute pair stays with its concept.
            ...(Array.isArray(existingData.correspondences)
              ? { correspondences: swapCorrespondences(readCorrespondences(existingData)) }
              : {}),
            ...(Array.isArray(existingData.relationCorrespondences)
              ? { relationCorrespondences: swapRelationCorrespondences(readRelationCorrespondences(existingData)) }
              : {}),
            // It becomes the one the metamodel has in this direction, as if it had been drawn this way.
            ...(relation
              ? {
                  ...(relation.edgeType !== existingData.edgeType ? getEdgeSemanticDefaults(relation.edgeType) : {}),
                  edgeType: relation.edgeType,
                  label: relation.label,
                  relationId: metaRelationIdOf(relation.id),
                  attributes: attributesForRelationChange(existingData.attributes, relation),
                }
              : {}),
          };
          const {
            data: normalizedData,
            markerStart,
            markerEnd,
          } = getEdgeMarkers(swappedDataInput);

          return {
            ...edge,
            source: edge.target,
            target: edge.source,
            sourceHandle: edge.targetHandle,
            targetHandle: edge.sourceHandle,
            type: normalizedData.edgeType,
            data: normalizedData,
            markerStart,
            markerEnd,
          };
        }),
      );
    },
    [edges, fitMap, nodes, projectType, relationEdges, setEdges, takeSnapshot, typeMetaById],
  );

  return {
    handleCopyNode,
    handleDeleteNode,
    handleDeleteEdge,
    handleToggleEdgeType,
    handleReverseEdgeDirection,
    instanceNodeTypeOptions,
    metamodelNodeTypeOptions,
    handleInlineNodeFieldChange,
    handleInlineEdgeFieldChange,
    handleSaveNodeData,
    handleSaveEdgeData,
  };
}
