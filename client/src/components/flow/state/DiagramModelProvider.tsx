import { inheritedAttributes } from "@shared/type-attributes";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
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
import type { DiagramNode, NodeAttribute, NodeData } from "../types";
import { metaRelationIdOf } from "@shared/relationships";
import type { RelationLook } from "../utils/line-look";
import { relationChoice, typeIdOf, type RelationChoice } from "../utils/relationship-defaults";
import { useMetamodelParts } from "../hooks/useMetamodelParts";
import { interfaceTypeIds } from "@shared/interfaces";
import { useDiagramStore, useDiagramStoreApi } from "./DiagramStoreProvider";
import { useFolding } from "./useFolding";

export interface DiagramModelInput {
  viewId: number;
  projectId: number;
  projectType: ProjectType;
  metamodelSetup?: MetamodelSetup | null;
  referencedMetamodelIds?: number[];
  referencedMetamodels?: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
}

type TypeMeta = {
  referenceTypeId: string;
  originTypeId: string;
  originProjectId?: number;
  label: string;
};

const EMPTY_IDS: number[] = [];
const EMPTY_METAMODELS: NonNullable<DiagramModelInput["referencedMetamodels"]> = [];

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
}: DiagramModelInput) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const flowQuery = useFlow(viewId);
  const viewQuery = useView(viewId);

  /** The open diagram is a pattern (its elements can be marked as slots). */
  const isPatternView = viewQuery.data?.viewType === "pattern";

  // Elements whose owning project differs from this one come from a
  // referenced project and are read-only here.
  const lastExternalNodeIds = useRef(new Set<string>());
  const externalNodeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const node of flowQuery.data?.nodes ?? []) {
      if (node.projectId !== projectId) ids.add(node.id);
    }
    // The diagram is fetched again after every save. The same elements keep the same set, or
    // every row of a large table would be drawn anew each time the diagram saves itself.
    const last = lastExternalNodeIds.current;
    if (ids.size === last.size && Array.from(ids).every((id) => last.has(id))) return last;
    lastExternalNodeIds.current = ids;
    return ids;
  }, [flowQuery.data, projectId]);
  const isExternalNode = useCallback((nodeId: string) => externalNodeIds.has(nodeId), [externalNodeIds]);

  const metamodelParts = useMetamodelParts({
    nodes,
    edges,
    projectType,
    referencedMetamodelIds,
    referencedMetamodels,
  });
  const { availablePartDefNodes, availablePartDefEdges, metamodelStatus, referencedModelRules, referencedRelationTypes } =
    metamodelParts;

  /** The rules written here: a model's apply to all its diagrams (#530), a metamodel's and a pattern's are the diagram's own. */
  const rulesOfWholeModel = projectType === "instance" && viewQuery.data !== undefined && !isPatternView;
  const { data: wholeModelRules } = useModelRules(projectId, projectType === "instance");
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

  /** In a model: the look its metamodels give a relationship, by the id a line records (`relationId`). */
  const relationLooks = useMemo(() => {
    const looks = new Map<string, RelationLook>();
    if (projectType !== "instance") return looks;
    for (const relation of relationEdges) if (relation.look) looks.set(metaRelationIdOf(relation.id), relation.look);
    return looks;
  }, [projectType, relationEdges]);
  /** What a relationship between two elements can be: any kind, or one of the metamodel's (#565). */
  const relationChoiceBetween = useCallback(
    (source: DiagramNode | undefined, target: DiagramNode | undefined): RelationChoice =>
      projectType === "instance" && metamodelStatus === "ready"
        ? relationChoice(typeIdOf(source, typeMetaById), typeIdOf(target, typeMetaById), fitMap, relationEdges)
        : { free: true },
    [fitMap, metamodelStatus, projectType, relationEdges, typeMetaById],
  );

  /** The types whose elements are interfaces. */
  const interfaceTypes = useMemo(() => interfaceTypeIds(availablePartDefNodes), [availablePartDefNodes]);
  const folding = useFolding(nodes, edges, interfaceTypes, projectType === "instance");
  const store = useDiagramStoreApi();
  useLayoutEffect(() => store.setState({ folding }), [folding, store]);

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
      relationLooks,
      relationChoiceBetween,
      interfaceTypes,
      folding,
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
      relationLooks,
      relationChoiceBetween,
      interfaceTypes,
      folding,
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
