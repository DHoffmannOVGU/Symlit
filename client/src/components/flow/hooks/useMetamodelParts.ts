import { withRelationshipAttributes } from "@/lib/type-attributes";
import type { NodeAttribute } from "../types";
import { typeStyle, type ElementStyle } from "@shared/element-style";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Edge } from "@xyflow/react";
import type { DiagramNode as Node } from "../types";
import { apiRequest } from "@/lib/queryClient";
import type { NodeData } from "../types";
import { ELEMENT_KINDS, elementKindStyle } from "../nodes/element-kinds";
import type { CustomEdgeData } from "../edges/CustomEdges";
import type { RelationLook } from "../utils/line-look";
import { modelRuleSchema, type ModelRule, type ProjectType } from "@shared/contracts";
import {
  getConfiguredMagicRelationTypes,
  isMagicNodeType,
  isMagicRelationType,
  normalizeMetamodelSetup,
  type MagicRelationType,
  type MetamodelSetup,
} from "@shared/metamodel-setup";
import { isEquivalenceEdgeType, readCorrespondences, type AttributeCorrespondence } from "@shared/equivalence";
import { canonicalizeReferencedModelRule } from "../rules/model-rules";
import { useEdgeContent, useNodeContent } from "../state/node-content";
import {
  resolveReferencedMetamodelFlow,
} from "../utils/metamodel-reference-resolution";

type PartDefSummary = { id: string; label: string };

export type PartDefEdge = {
  id: string;
  edgeType: CustomEdgeData["edgeType"];
  label?: string;
  /** UML multiplicity, one range or `<source end> : <target end>`. */
  multiplicity?: string;
  sourceTypeId: string;
  targetTypeId: string;
  /** The attributes the relationship defines; relationships made from it start with them. */
  attributes?: NodeAttribute[];
  /** On a Same as: which attributes of its two types correspond. */
  correspondences?: AttributeCorrespondence[];
  /** The colour and thickness chosen for it; lines made from it are drawn the same. */
  look?: RelationLook;
};

type MetamodelEdgeLike = Pick<Edge, "id" | "source" | "target" | "data" | "type"> & {
  edgeType?: string | null;
};

export type PartTypeOption = {
  id: string;
  label: string;
  icon?: string;
  color?: string;
};

const getEdgeType = (value: unknown): CustomEdgeData["edgeType"] =>
  isMagicRelationType(value)
    ? value
    : "association";

/** The built-in types (one per kind) that a model without a metamodel can use. */
const DEFAULT_INSTANCE_TYPE_NODES: Node[] = ELEMENT_KINDS.map((kind) => ({
  id: kind.builtInTypeId,
  type: kind.id,
  position: { x: 0, y: 0 },
  data: { label: kind.label, type: kind.label, icon: kind.iconName, color: kind.color },
}));

/** Icon and colour of an element kind (Object, Behavior, ...) when it has none of its own. */
export const getDefaultStyleForType = elementKindStyle;

type ReferencedParts = {
  partDefs: PartDefSummary[];
  partDefNodes: Node[];
  partDefEdges: PartDefEdge[];
  modelRules: ModelRule[];
  relationTypes: MagicRelationType[];
};

/** Whether the referenced metamodels' types are here: until then every element seems to have a type that is missing (#438). */
export type MetamodelStatus = "loading" | "ready" | "failed";

const NO_REFERENCED_PARTS: ReferencedParts = {
  partDefs: [],
  partDefNodes: [],
  partDefEdges: [],
  modelRules: [],
  relationTypes: [],
};

/** A diagram without types of its own (every model diagram): one constant, so lists built on it keep their identity. */
const NO_INTERNAL_TYPES: { partDefNodes: Node[]; partDefs: PartDefSummary[]; edges: PartDefEdge[] } = {
  partDefNodes: [],
  partDefs: [],
  edges: [],
};

type ReferencedFlow = {
  nodes?: Parameters<typeof resolveReferencedMetamodelFlow>[0]["nodes"];
  edges?: Parameters<typeof resolveReferencedMetamodelFlow>[0]["edges"];
};

/** The JSON a GET answers, or `null` when the thing is gone (404). */
async function getJson<T>(url: string): Promise<T | null> {
  const res = await apiRequest("GET", url, undefined, { allowNotFound: true });
  return res ? ((await res.json()) as T) : null;
}

/**
 * Loads the types, relationships and rules of the referenced metamodels (and
 * the ones they reference). Requests that do not depend on each other go out
 * together: the projects of one level of references, then the diagram lists
 * of all metamodels, then all their diagrams. The result is put together in
 * the same order as if they had been loaded one by one.
 */
async function loadReferencedParts(
  referencedMetamodelIds: number[],
  referencedMetamodels: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>,
  isCancelled: () => boolean,
): Promise<ReferencedParts | null> {
  // Breadth first, one level of references at a time.
  const metamodelIdsToLoad = new Set<number>();
  const allRelationTypes: MagicRelationType[] = [];
  let level = referencedMetamodelIds;
  while (level.length > 0) {
    const ids = level.filter((id, index) => id && !metamodelIdsToLoad.has(id) && level.indexOf(id) === index);
    ids.forEach((id) => metamodelIdsToLoad.add(id));
    const projects = await Promise.all(
      ids.map(
        async (id): Promise<{ metamodelSetup?: unknown; referencedMetamodels?: unknown } | undefined> =>
          (await getJson(`/api/projects/${id}`)) ?? referencedMetamodels.find((candidate) => candidate.id === id),
      ),
    );
    if (isCancelled()) return null;
    const next: number[] = [];
    for (const project of projects) {
      if (!project) continue;
      allRelationTypes.push(...getConfiguredMagicRelationTypes(normalizeMetamodelSetup(project.metamodelSetup)));
      const nestedIds = Array.isArray(project.referencedMetamodels) ? (project.referencedMetamodels as number[]) : [];
      next.push(...nestedIds.filter((id) => !metamodelIdsToLoad.has(id)));
    }
    level = next;
  }

  const metamodelIds = Array.from(metamodelIdsToLoad);
  const viewLists = await Promise.all(
    metamodelIds.map((mmId) => getJson<Array<{ id: number; modelRules?: unknown }>>(`/api/projects/${mmId}/views`)),
  );
  if (isCancelled()) return null;
  const flows = await Promise.all(
    viewLists.map((mmViews) => Promise.all((mmViews ?? []).map((view) => getJson<ReferencedFlow>(`/api/views/${view.id}/flow`)))),
  );
  if (isCancelled()) return null;

  const parts: ReferencedParts = { partDefs: [], partDefNodes: [], partDefEdges: [], modelRules: [], relationTypes: [] };
  metamodelIds.forEach((mmId, metamodelIndex) => {
    (viewLists[metamodelIndex] ?? []).forEach((view, viewIndex) => {
      const loaded = flows[metamodelIndex][viewIndex];
      const flow = loaded ?? {};
      // A type shown from a metamodel this one builds on belongs to that one (#68).
      const shownFrom = new Map(
        (flow.nodes ?? []).flatMap((node) => {
          const owner = (node as { projectId?: unknown }).projectId;
          return typeof owner === "number" ? [[node.id, owner] as const] : [];
        }),
      );
      if (Array.isArray(view.modelRules)) {
        view.modelRules.forEach((candidate: unknown) => {
          const parsed = modelRuleSchema.safeParse(candidate);
          if (parsed.success) parts.modelRules.push(canonicalizeReferencedModelRule(parsed.data, mmId, view.id, (id) => shownFrom.get(id)));
        });
      }
      if (!loaded) return;
      const resolved = resolveReferencedMetamodelFlow({
        metamodelId: mmId,
        viewId: view.id,
        nodes: flow.nodes ?? [],
        edges: flow.edges ?? [],
      });
      parts.partDefs.push(...resolved.partDefs);
      parts.partDefNodes.push(...resolved.partDefNodes);
      parts.partDefEdges.push(...resolved.partDefEdges);
    });
  });
  parts.relationTypes = Array.from(new Set(allRelationTypes));
  return parts;
}

export function useMetamodelParts({
  nodes: liveNodes,
  edges: liveEdges,
  projectType,
  referencedMetamodelIds,
  referencedMetamodels,
}: {
	  nodes: Node[];
	  edges: MetamodelEdgeLike[];
  projectType: ProjectType;
  referencedMetamodelIds: number[];
  referencedMetamodels: Array<{
    id: number;
    name: string;
    metamodelSetup?: MetamodelSetup | null;
  }>;
}) {
  // The types depend on what the elements and relationships are, not where
  // they are or whether they are selected: moving or clicking one changes
  // nothing here, so the diagram model keeps its identity (#260).
  const nodes = useNodeContent(liveNodes);
  const edges = useEdgeContent(liveEdges);
  const hasReferences = referencedMetamodelIds.length > 0;
  const referencesKey = `${projectType}:${referencedMetamodelIds.join(",")}`;
  const latestReferencedMetamodels = useRef(referencedMetamodels);
  latestReferencedMetamodels.current = referencedMetamodels;

  // The referenced metamodels are loaded once per set of references (and
  // again when the window comes back into focus, for changes made in another
  // tab), not on every edit of the open diagram. Only a different set of
  // references clears them, so a removed metamodel's types do not linger.
  const [referenced, setReferenced] = useState<{ key: string; parts: ReferencedParts; status: MetamodelStatus }>({
    key: "",
    parts: NO_REFERENCED_PARTS,
    status: "loading",
  });
  const [reloads, setReloads] = useState(0);
  /** Reads the metamodels again, after a change made to one from here. */
  const reloadMetamodels = useCallback(() => setReloads((count) => count + 1), []);
  useEffect(() => {
    if (!hasReferences) return;
    const reload = () => {
      if (document.visibilityState === "visible") setReloads((count) => count + 1);
    };
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [hasReferences]);
  useEffect(() => {
    let cancelled = false;
    if (!hasReferences) {
      setReferenced({ key: referencesKey, parts: NO_REFERENCED_PARTS, status: "ready" });
      return;
    }
    setReferenced((current) => (current.key === referencesKey ? current : { key: referencesKey, parts: NO_REFERENCED_PARTS, status: "loading" }));
    loadReferencedParts(referencedMetamodelIds, latestReferencedMetamodels.current, () => cancelled)
      .then((parts) => {
        if (!cancelled && parts) setReferenced({ key: referencesKey, parts, status: "ready" });
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to fetch metamodel nodes:", err);
        // The types already here stay when loading them again fails.
        setReferenced((current) =>
          current.key === referencesKey && current.status === "ready"
            ? current
            : { key: referencesKey, parts: NO_REFERENCED_PARTS, status: "failed" },
        );
      });
    return () => {
      cancelled = true;
    };
    // referencedMetamodelIds is covered by referencesKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referencesKey, hasReferences, reloads]);
  const referencedParts = referenced.key === referencesKey ? referenced.parts : NO_REFERENCED_PARTS;
  const metamodelStatus: MetamodelStatus = !hasReferences ? "ready" : referenced.key === referencesKey ? referenced.status : "loading";

  // The open diagram's own types (in a metamodel). A type's panel leaves the
  // type itself out of its choices (NodeAttributePanel), not this list.
  const internal = useMemo(() => {
    const internalPartDefNodes = nodes.filter((n) => isMagicNodeType(n.type));
    if (internalPartDefNodes.length === 0) return NO_INTERNAL_TYPES;
    const partDefNodeIds = new Set(internalPartDefNodes.map((n) => n.id));
    const internalPartDefs = internalPartDefNodes
      .map((n) => ({ id: n.id, label: n.data.label }))
      .filter((def): def is { id: string; label: string } => !!def.label);
    const internalMetaEdges: PartDefEdge[] = edges
      .filter((edge) => partDefNodeIds.has(edge.source) && partDefNodeIds.has(edge.target))
      .map((edge) => {
        const data = edge.data as CustomEdgeData | undefined;
        const edgeType = getEdgeType(edge.edgeType || edge.type || data?.edgeType);
        return {
          id: edge.id,
          edgeType,
          label: data?.label,
          multiplicity: data?.multiplicity,
          sourceTypeId: edge.source,
          targetTypeId: edge.target,
          ...withRelationshipAttributes(data),
          ...(isEquivalenceEdgeType(edgeType) ? { correspondences: readCorrespondences(data) } : {}),
        };
      });
    return { partDefNodes: internalPartDefNodes, partDefs: internalPartDefs, edges: internalMetaEdges };
  }, [edges, nodes]);

  const availablePartDefs = useMemo<PartDefSummary[]>(() => {
    if (!hasReferences) {
      const deduped = Array.from(new Map(internal.partDefs.map((def) => [def.label, def])).values());
      if (projectType !== "instance") return deduped;
      const defaultPartDefs = DEFAULT_INSTANCE_TYPE_NODES.map((node) => ({
        id: node.id,
        label: (node.data as NodeData | undefined)?.label || node.id,
      }));
      return [...defaultPartDefs, ...deduped];
    }
    return Array.from(
      new Map([...internal.partDefs, ...referencedParts.partDefs].map((def) => [def.label, def])).values(),
    );
  }, [hasReferences, internal.partDefs, projectType, referencedParts.partDefs]);
  const availablePartDefNodes = useMemo<Node[]>(() => {
    if (!hasReferences) {
      return projectType === "instance"
        ? [...DEFAULT_INSTANCE_TYPE_NODES, ...internal.partDefNodes]
        : internal.partDefNodes;
    }
    return internal.partDefNodes.length === 0
      ? referencedParts.partDefNodes
      : [...internal.partDefNodes, ...referencedParts.partDefNodes];
  }, [hasReferences, internal.partDefNodes, projectType, referencedParts.partDefNodes]);
  const availablePartDefEdges = useMemo<PartDefEdge[]>(() => {
    if (!hasReferences) return internal.edges;
    return internal.edges.length === 0 ? referencedParts.partDefEdges : [...internal.edges, ...referencedParts.partDefEdges];
  }, [hasReferences, internal.edges, referencedParts.partDefEdges]);
  const referencedModelRules = referencedParts.modelRules;
  const referencedRelationTypes = referencedParts.relationTypes;

  const partDefStyleById = useMemo(() => {
    return new Map<string, ElementStyle>(
      availablePartDefNodes.map((node) => {
        return [node.id, typeStyle(node.data, getDefaultStyleForType(node.type))];
      }),
    );
  }, [availablePartDefNodes]);

  const partTypeOptions = useMemo<PartTypeOption[]>(() => {
    const deduped = new Map<string, PartTypeOption>();
    availablePartDefNodes.forEach((node) => {
      const data = node.data as NodeData | undefined;
      const label = data?.label?.trim();
      if (!label) return;
      if (deduped.has(label)) return;
      const defaults = getDefaultStyleForType(node.type);
      deduped.set(label, {
        id: node.id,
        label,
        icon: data?.icon || defaults.icon,
        color: data?.color || defaults.color,
      });
    });
    return Array.from(deduped.values());
  }, [availablePartDefNodes]);

  return useMemo(
    () => ({
      availablePartDefs,
      availablePartDefNodes,
      availablePartDefEdges,
      partDefStyleById,
      partTypeOptions,
      referencedModelRules,
      referencedRelationTypes,
      metamodelStatus,
      reloadMetamodels,
    }),
    [
      availablePartDefs,
      availablePartDefNodes,
      availablePartDefEdges,
      partDefStyleById,
      partTypeOptions,
      referencedModelRules,
      referencedRelationTypes,
      metamodelStatus,
      reloadMetamodels,
    ],
  );
}
