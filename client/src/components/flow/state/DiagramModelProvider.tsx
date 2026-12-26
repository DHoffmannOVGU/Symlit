import { inheritedAttributes } from "@shared/type-attributes";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { ProjectType } from "@shared/schema";
import {
  getConfiguredMagicNodeTypes,
  getConfiguredMagicRelationTypes,
  getMetamodelRelationTypes,
  isTypeLevelRelationType,
  magicNodeTypeCatalog,
  type MagicRelationType,
  type MetamodelSetup,
} from "@shared/metamodel-setup";
import { typeParentMap } from "@shared/metamodel-inheritance";
import { fittingTypes } from "@shared/same-as";
import { useFlow } from "@/hooks/use-flow";
import { useModelRules, useView } from "@/hooks/use-views";
import type { NodeAttribute, NodeData } from "../types";
import { useMetamodelParts } from "../hooks/useMetamodelParts";
import { useDiagramStore } from "./DiagramStoreProvider";

export interface DiagramModelInput {
  viewId: number;
  projectId: number;
  projectType: ProjectType;
  metamodelSetup?: MetamodelSetup | null;
  referencedMetamodelIds?: number[];
  referencedMetamodels?: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
  /** Projects linked to this one: their elements can be shown and related here, and are edited there. */
  linkedProjects?: Array<{ id: number; name: string }>;
}

type TypeMeta = {
  referenceTypeId: string;
  originTypeId: string;
  originProjectId?: number;
  label: string;
};

const EMPTY_IDS: number[] = [];
const EMPTY_METAMODELS: NonNullable<DiagramModelInput["referencedMetamodels"]> = [];
const NO_LINKED_PROJECTS: NonNullable<DiagramModelInput["linkedProjects"]> = [];

/**
 * Read-only information about the open diagram's model: which project and
 * view it is, the element and relationship types its metamodel(s) allow,
 * type inheritance, model rules, and which elements come from referenced
 * projects. Computed once here and read with `useDiagramModel()`.
 */
function useDiagramModelValue({
  viewId,
  projectId,
  projectType,
  metamodelSetup,
  referencedMetamodelIds = EMPTY_IDS,
  referencedMetamodels = EMPTY_METAMODELS,
  linkedProjects = NO_LINKED_PROJECTS,
}: DiagramModelInput) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const flowQuery = useFlow(viewId);
  const viewQuery = useView(viewId);

  /** The open diagram is a pattern (its elements can be marked as slots). */
  const isPatternView = viewQuery.data?.viewType === "pattern";

  // Elements whose owning project differs from this one come from a
  // referenced or a linked project and are read-only here.
  const externalNodes = useMemo(() => {
    const homes = new Map<string, number>();
    for (const node of flowQuery.data?.nodes ?? []) {
      if (node.projectId !== projectId) homes.set(node.id, node.projectId);
    }
    return homes;
  }, [flowQuery.data, projectId]);
  const isExternalNode = useCallback((nodeId: string) => externalNodes.has(nodeId), [externalNodes]);
  /** The linked project an element belongs to; undefined for this project's own and for metamodel types. */
  const linkedHomeOf = useCallback(
    (nodeId: string) => linkedProjects.find((project) => project.id === externalNodes.get(nodeId)),
    [externalNodes, linkedProjects],
  );

  const metamodelParts = useMetamodelParts({
    nodes,
    edges,
    projectType,
    referencedMetamodelIds,
    referencedMetamodels,
  });
  const { availablePartDefNodes, availablePartDefEdges, referencedModelRules, referencedRelationTypes } =
    metamodelParts;

  /** The rules written here: a model's apply to all its diagrams (#530), a metamodel's and a pattern's are the diagram's own. */
  const rulesOfWholeModel = projectType === "instance" && viewQuery.data !== undefined && !isPatternView;
  const modelProjectIds = useMemo(() => [projectId, ...linkedProjects.map((project) => project.id)], [linkedProjects, projectId]);
  const wholeModelRules = useModelRules(modelProjectIds, projectType === "instance");
  const diagramRules = viewQuery.data?.modelRules;
  const localModelRules = useMemo(
    () => (rulesOfWholeModel ? wholeModelRules : diagramRules) ?? [],
    [diagramRules, rulesOfWholeModel, wholeModelRules],
  );
  const activeModelRules = useMemo(
    () =>
      projectType === "metamodel"
        ? localModelRules
        : projectType === "instance"
          ? [...referencedModelRules, ...localModelRules]
          : [],
    [localModelRules, projectType, referencedModelRules],
  );
  const inheritedModelRuleIds = useMemo(
    () => new Set(referencedModelRules.map((rule) => rule.id)),
    [referencedModelRules],
  );

  const typeMetaById = useMemo(
    () =>
      new Map<string, TypeMeta>(
        availablePartDefNodes.map((node) => {
          const data = node.data as unknown as
            | (NodeData & { _referenceTypeId?: string; _originTypeId?: string; _originProjectId?: number })
            | undefined;
          return [
            node.id,
            {
              referenceTypeId: data?._referenceTypeId || node.id,
              originTypeId: data?._originTypeId || node.id,
              originProjectId: data?._originProjectId,
              label: data?.label || node.id,
            },
          ];
        }),
      ),
    [availablePartDefNodes],
  );

  const parentMap = useMemo(
    () => typeParentMap(availablePartDefEdges, availablePartDefNodes),
    [availablePartDefEdges, availablePartDefNodes],
  );
  /** Which types an element fits, for relationships and pattern slots: also those Same as its own (#381). */
  const fitMap = useMemo(() => fittingTypes(availablePartDefEdges, parentMap), [availablePartDefEdges, parentMap]);
  /** The attributes a type inherits, given its own: its formulas read them too. */
  const inheritedBy = useMemo(() => {
    const inherited = inheritedAttributes(
      availablePartDefNodes.map((type) => ({ id: type.id, attributes: type.data?.attributes })),
      parentMap,
    );
    return (typeId: string, own: unknown) => inherited(typeId, own) as unknown as NodeAttribute[];
  }, [availablePartDefNodes, parentMap]);
  const relationEdges = useMemo(
    () => availablePartDefEdges.filter((edge) => !isTypeLevelRelationType(edge.edgeType)),
    [availablePartDefEdges],
  );

  /** Relationship types allowed here; undefined means "all". */
  const configuredRelationTypes = useMemo<MagicRelationType[] | undefined>(() => {
    if (projectType === "metamodel") return getMetamodelRelationTypes(metamodelSetup);
    // Same as lines up metamodel concepts; model elements do not draw it.
    if (projectType === "instance" && referencedMetamodelIds.length > 0)
      return referencedRelationTypes.filter((type) => type !== "equivalence");
    return undefined;
  }, [metamodelSetup, projectType, referencedMetamodelIds.length, referencedRelationTypes]);
  const edgeTypeCycle = useMemo(
    () => configuredRelationTypes ?? getConfiguredMagicRelationTypes(null),
    [configuredRelationTypes],
  );

  /** Element type the metamodel creates by default. */
  const metamodelDefaultType = useMemo(() => {
    if (projectType !== "metamodel") return undefined;
    const defaultType = magicNodeTypeCatalog.find(
      (item) => item.id === getConfiguredMagicNodeTypes(metamodelSetup)[0],
    );
    return defaultType ? { id: defaultType.id, label: defaultType.label, icon: defaultType.iconName } : undefined;
  }, [metamodelSetup, projectType]);

  return useMemo(
    () => ({
      viewId,
      projectId,
      projectType,
      metamodelSetup,
      referencedMetamodels,
      isPatternView,
      isExternalNode,
      linkedHomeOf,
      ...metamodelParts,
      localModelRules,
      rulesOfWholeModel,
      activeModelRules,
      inheritedModelRuleIds,
      typeMetaById,
      parentMap,
      fitMap,
      inheritedBy,
      relationEdges,
      configuredRelationTypes,
      edgeTypeCycle,
      metamodelDefaultType,
    }),
    [
      viewId,
      projectId,
      projectType,
      metamodelSetup,
      referencedMetamodels,
      isPatternView,
      isExternalNode,
      linkedHomeOf,
      metamodelParts,
      localModelRules,
      rulesOfWholeModel,
      activeModelRules,
      inheritedModelRuleIds,
      typeMetaById,
      parentMap,
      fitMap,
      inheritedBy,
      relationEdges,
      configuredRelationTypes,
      edgeTypeCycle,
      metamodelDefaultType,
    ],
  );
}

export type DiagramModel = ReturnType<typeof useDiagramModelValue>;

const DiagramModelContext = createContext<DiagramModel | null>(null);

export function DiagramModelProvider({ children, ...input }: DiagramModelInput & { children: ReactNode }) {
  const value = useDiagramModelValue(input);
  return <DiagramModelContext.Provider value={value}>{children}</DiagramModelContext.Provider>;
}

export function useDiagramModel(): DiagramModel {
  const model = useContext(DiagramModelContext);
  if (!model) throw new Error("useDiagramModel must be used inside <DiagramModelProvider>.");
  return model;
}
