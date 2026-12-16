import { withRelationshipAttributes } from "@/lib/type-attributes";
import type { NodeAttribute } from "../types";
import { typeStyle, type ElementStyle } from "@/lib/element-style";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Edge } from "@xyflow/react";
import type { DiagramNode as Node } from "../types";
import { apiRequest } from "@/lib/queryClient";
import { PARTDEF_DEFAULT_ACCENT_COLOR } from "../nodes/PartDefNode";
import { ACTIONDEF_DEFAULT_ACCENT_COLOR } from "../nodes/ActionDefNode";
import { CONCERNDEF_DEFAULT_ACCENT_COLOR } from "../nodes/ConcernDefNode";
import { AGENTDEF_DEFAULT_ACCENT_COLOR } from "../nodes/AgentDefNode";
import { REQUIREMENTDEF_DEFAULT_ACCENT_COLOR } from "../nodes/RequirementDefNode";
import { EVENTDEF_DEFAULT_ACCENT_COLOR } from "../nodes/EventDefNode";
import { CAPABILITYDEF_DEFAULT_ACCENT_COLOR } from "../nodes/CapabilityDefNode";
import { MEASUREDEF_DEFAULT_ACCENT_COLOR } from "../nodes/MeasureDefNode";
import type { NodeData } from "../types";
import type { CustomEdgeData } from "../edges/CustomEdges";
import { modelRuleSchema, type ModelRule, type ProjectType } from "@shared/contracts";
import {
  getConfiguredMagicRelationTypes,
  isMagicRelationType,
  normalizeMetamodelSetup,
  type MagicRelationType,
  type MetamodelSetup,
} from "@shared/metamodel-setup";
import { canonicalizeReferencedModelRule } from "../rules/model-rules";
import { useNodeContent } from "../state/node-content";
import {
  METAMODEL_NODE_TYPES,
  resolveReferencedMetamodelFlow,
} from "../utils/metamodel-reference-resolution";

type PartDefSummary = { id: string; label: string };

export type PartDefEdge = {
  id: string;
  edgeType: CustomEdgeData["edgeType"];
  flowType?: CustomEdgeData["flowType"];
  label?: string;
  /** UML multiplicity, one range or `<source end> : <target end>`. */
  multiplicity?: string;
  sourceTypeId: string;
  targetTypeId: string;
  /** The attributes the relationship defines; relationships made from it start with them. */
  attributes?: NodeAttribute[];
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

const DEFAULT_INSTANCE_TYPE_NODES: Node[] = [
  {
    id: "__default_part__",
    type: "partdef",
    position: { x: 0, y: 0 },
    data: { label: "Object", type: "Object", icon: "Box", color: PARTDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_action__",
    type: "actiondef",
    position: { x: 0, y: 0 },
    data: { label: "Behavior", type: "Behavior", icon: "Zap", color: ACTIONDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_concern__",
    type: "concerndef",
    position: { x: 0, y: 0 },
    data: { label: "Concern", type: "Concern", icon: "Shield", color: CONCERNDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_agent__",
    type: "agentdef",
    position: { x: 0, y: 0 },
    data: { label: "Performer", type: "Performer", icon: "Bot", color: AGENTDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_requirement__",
    type: "requirementdef",
    position: { x: 0, y: 0 },
    data: { label: "Need", type: "Need", icon: "BadgeCheck", color: REQUIREMENTDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_event__",
    type: "eventdef",
    position: { x: 0, y: 0 },
    data: { label: "Event", type: "Event", icon: "Radio", color: EVENTDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_capability__",
    type: "capabilitydef",
    position: { x: 0, y: 0 },
    data: { label: "Capability", type: "Capability", icon: "Gem", color: CAPABILITYDEF_DEFAULT_ACCENT_COLOR },
  },
  {
    id: "__default_measure__",
    type: "measuredef",
    position: { x: 0, y: 0 },
    data: { label: "Measure", type: "Measure", icon: "Gauge", color: MEASUREDEF_DEFAULT_ACCENT_COLOR },
  },
];

/** Icon and colour of an element kind (Object, Behavior, ...) when it has none of its own. */
export const getDefaultStyleForType = (type: string | undefined) => {
  switch (type) {
    case "actiondef":
      return { icon: "Zap", color: ACTIONDEF_DEFAULT_ACCENT_COLOR };
    case "concerndef":
      return { icon: "Shield", color: CONCERNDEF_DEFAULT_ACCENT_COLOR };
    case "agentdef":
      return { icon: "Bot", color: AGENTDEF_DEFAULT_ACCENT_COLOR };
    case "requirementdef":
      return { icon: "BadgeCheck", color: REQUIREMENTDEF_DEFAULT_ACCENT_COLOR };
    case "eventdef":
      return { icon: "Radio", color: EVENTDEF_DEFAULT_ACCENT_COLOR };
    case "capabilitydef":
      return { icon: "Gem", color: CAPABILITYDEF_DEFAULT_ACCENT_COLOR };
    case "measuredef":
      return { icon: "Gauge", color: MEASUREDEF_DEFAULT_ACCENT_COLOR };
    default:
      return { icon: "Box", color: PARTDEF_DEFAULT_ACCENT_COLOR };
  }
};

type ReferencedParts = {
  partDefs: PartDefSummary[];
  partDefNodes: Node[];
  partDefEdges: PartDefEdge[];
  modelRules: ModelRule[];
  relationTypes: MagicRelationType[];
};

const NO_REFERENCED_PARTS: ReferencedParts = {
  partDefs: [],
  partDefNodes: [],
  partDefEdges: [],
  modelRules: [],
  relationTypes: [],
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
  edges,
  projectType,
  referencedMetamodelIds,
  referencedMetamodels,
  selectedNodeId,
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
  selectedNodeId: string | null;
}) {
  // The types depend on what the elements are, not where: moving one changes nothing here.
  const nodes = useNodeContent(liveNodes);
  const hasReferences = referencedMetamodelIds.length > 0;
  const referencesKey = `${projectType}:${referencedMetamodelIds.join(",")}`;
  const latestReferencedMetamodels = useRef(referencedMetamodels);
  latestReferencedMetamodels.current = referencedMetamodels;

  // The referenced metamodels are loaded once per set of references (and
  // again when the window comes back into focus, for changes made in another
  // tab), not on every edit of the open diagram. Only a different set of
  // references clears them, so a removed metamodel's types do not linger.
  const [referenced, setReferenced] = useState<{ key: string; parts: ReferencedParts }>({
    key: "",
    parts: NO_REFERENCED_PARTS,
  });
  const [reloads, setReloads] = useState(0);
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
      setReferenced({ key: referencesKey, parts: NO_REFERENCED_PARTS });
      return;
    }
    setReferenced((current) => (current.key === referencesKey ? current : { key: referencesKey, parts: NO_REFERENCED_PARTS }));
    loadReferencedParts(referencedMetamodelIds, latestReferencedMetamodels.current, () => cancelled)
      .then((parts) => {
        if (!cancelled && parts) setReferenced({ key: referencesKey, parts });
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to fetch metamodel nodes:", err);
        setReferenced({ key: referencesKey, parts: NO_REFERENCED_PARTS });
      });
    return () => {
      cancelled = true;
    };
    // referencedMetamodelIds is covered by referencesKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referencesKey, hasReferences, reloads]);
  const referencedParts = referenced.key === referencesKey ? referenced.parts : NO_REFERENCED_PARTS;

  // The open diagram's own types (in a metamodel), except the selected one.
  const internal = useMemo(() => {
    const internalPartDefNodes = nodes.filter(
      (n) => METAMODEL_NODE_TYPES.has(n.type || "") && n.id !== selectedNodeId,
    );
    const partDefNodeIds = new Set(internalPartDefNodes.map((n) => n.id));
    const internalPartDefs = internalPartDefNodes
      .map((n) => ({ id: n.id, label: n.data.label }))
      .filter((def): def is { id: string; label: string } => !!def.label);
    const internalMetaEdges: PartDefEdge[] = internalPartDefNodes.length === 0
      ? []
      : edges
          .filter((edge) => partDefNodeIds.has(edge.source) && partDefNodeIds.has(edge.target))
          .map((edge) => {
            const data = edge.data as CustomEdgeData | undefined;
            const edgeType = getEdgeType(edge.edgeType || edge.type || data?.edgeType);
            return {
              id: edge.id,
              edgeType,
              flowType: data?.flowType as CustomEdgeData["flowType"] | undefined,
              label: data?.label,
              multiplicity: data?.multiplicity,
              sourceTypeId: edge.source,
              targetTypeId: edge.target,
              ...withRelationshipAttributes(data),
            };
          });
    return { partDefNodes: internalPartDefNodes, partDefs: internalPartDefs, edges: internalMetaEdges };
  }, [edges, nodes, selectedNodeId]);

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
    }),
    [
      availablePartDefs,
      availablePartDefNodes,
      availablePartDefEdges,
      partDefStyleById,
      partTypeOptions,
      referencedModelRules,
      referencedRelationTypes,
    ],
  );
}
