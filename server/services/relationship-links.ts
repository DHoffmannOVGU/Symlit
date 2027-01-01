import { and, eq } from "drizzle-orm";
import { interfaceTypeIds } from "@shared/interfaces";
import { isTypeLevelRelationType } from "@shared/metamodel-setup";
import { qualifiedTypeId, typeParentMap } from "@shared/metamodel-inheritance";
import { deriveRelationId, graphElementOf, graphRelationshipOf, type GraphAttribute, type MetaRelation, type RelationKnowledge } from "@shared/related-formula";
import { isQualifiedRelationId } from "@shared/relationships";
import { sameAsOf } from "@shared/same-as";
import { listsOfProject, readValueLists, type ProjectWithLists, type ValueList } from "@shared/value-lists";
import { edges, nodes, projects, views } from "@shared/schema";
import { db } from "../db";
import { storage } from "../storage";
import { readNodes } from "./read-steps";

/*
 * Which metamodel relationship a model relationship stands for. New
 * relationships record it when they are made from Symlit's suggestion
 * (`data.relationId`); for older ones it is worked out as validation does,
 * from their types, name and kind. Related Formulas match relationships by it,
 * so that a renamed metamodel relationship keeps counting.
 */

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The lists a project's attributes can have values for (#473): its own, and those of the metamodels it builds on. */
export async function valueListsOf(project: ProjectWithLists): Promise<ValueList[]> {
  const metamodels = new Map<number, ProjectWithLists>();
  const queue = [...(project.referencedMetamodels ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const metamodel = metamodels.has(id) ? undefined : await storage.getProject(id);
    if (!metamodel) continue;
    metamodels.set(id, metamodel);
    queue.push(...(metamodel.referencedMetamodels ?? []));
  }
  return listsOfProject(project, Array.from(metamodels.values()));
}

/**
 * The relationships and Generalizations of metamodels (and of the metamodels
 * they build on), with type ids as models refer to them (`mm:<project>:<type>`),
 * and the names of the attributes their types and relationships define.
 * `ownLists`: the lists of the model itself (#537), which come first.
 */
export async function metamodelKnowledge(metamodelIds: number[], ownLists?: unknown): Promise<Required<Pick<RelationKnowledge, "relations" | "parentMap" | "typeNames" | "sameAs" | "lists" | "interfaceTypes">> & { attributeNames: string[] }> {
  const relations: MetaRelation[] = [];
  const typeNames = new Map<string, string>();
  const attributeNames = new Set<string>();
  const lists: ValueList[] = readValueLists(ownLists);
  const types: Array<{ id: string; type?: string }> = [];
  const typeAttributes = new Map<string, GraphAttribute[]>();
  const specializations: Array<{ id: string; data: { typeId: string } }> = [];
  const queue = [...metamodelIds];
  const seen = new Set<number>();
  while (queue.length > 0) {
    const metamodelId = queue.shift()!;
    if (seen.has(metamodelId)) continue;
    seen.add(metamodelId);
    const project = await storage.getProject(metamodelId);
    if (!project || project.projectType !== "metamodel") continue;
    queue.push(...((project.referencedMetamodels as number[] | null) ?? []));
    for (const list of readValueLists(project.valueLists)) if (!lists.some((known) => known.id === list.id)) lists.push(list);
    const data = await storage.getProjectExportData(metamodelId);
    for (const view of data.views) {
      const ownerOf = new Map(view.nodes.map((node) => [node.id, (node as { projectId?: number }).projectId ?? metamodelId]));
      const typeIdOf = (nodeId: string) => `mm:${ownerOf.get(nodeId) ?? metamodelId}:${nodeId}`;
      for (const node of view.nodes) {
        types.push({ id: typeIdOf(node.id), type: node.type });
        const label = recordOf(node.data).label;
        if (typeof label === "string" && label.trim() && !typeNames.has(typeIdOf(node.id))) typeNames.set(typeIdOf(node.id), label);
        const { attributes } = graphElementOf(node);
        typeAttributes.set(typeIdOf(node.id), attributes);
        for (const attribute of attributes) attributeNames.add(attribute.name);
        const parent = recordOf(node.data).typeId;
        if (typeof parent === "string" && parent) {
          specializations.push({ id: typeIdOf(node.id), data: { typeId: qualifiedTypeId(parent, ownerOf.get(node.id) ?? metamodelId) } });
        }
      }
      for (const edge of view.edges) {
        if (!ownerOf.has(edge.source) || !ownerOf.has(edge.target)) continue;
        const relationship = graphRelationshipOf(edge);
        for (const attribute of relationship.attributes ?? []) attributeNames.add(attribute.name);
        relations.push({
          id: edge.id,
          label: relationship.name,
          edgeType: relationship.kind ?? "association",
          sourceTypeId: typeIdOf(edge.source),
          targetTypeId: typeIdOf(edge.target),
          ...(relationship.correspondences ? { correspondences: relationship.correspondences } : {}),
        });
      }
    }
  }
  const parentMap = typeParentMap(relations, specializations);
  return {
    relations: relations.filter((relation) => !isTypeLevelRelationType(relation.edgeType)),
    parentMap,
    typeNames,
    lists,
    interfaceTypes: interfaceTypeIds(types),
    attributeNames: Array.from(attributeNames),
    sameAs: sameAsOf(relations, (typeId) => typeAttributes.get(typeId), parentMap),
  };
}

/**
 * Records, on every model relationship that does not say yet (or not in a way
 * that can be found, `isQualifiedRelationId`), which
 * metamodel relationship it stands for, where that can be worked out. Runs at
 * start; does nothing for relationships that say already, so it is cheap
 * after the first time. With `userId`, only this user's models are looked
 * through. Returns how many it recorded.
 */
export async function recordRelationshipLinks(userId?: number): Promise<number> {
  const models = await db.select().from(projects).where(and(eq(projects.projectType, "instance"), userId === undefined ? undefined : eq(projects.userId, userId)));
  const knowledgeOf = new Map<string, Awaited<ReturnType<typeof metamodelKnowledge>>>();
  let recorded = 0;
  for (const model of models) {
    const referenced = (model.referencedMetamodels as number[] | null) ?? [];
    if (referenced.length === 0) continue;
    const key = [...referenced].sort((a, b) => a - b).join(",");
    let knowledge = knowledgeOf.get(key);
    if (!knowledge) {
      knowledge = await metamodelKnowledge(referenced);
      knowledgeOf.set(key, knowledge);
    }
    if (knowledge.relations.length === 0) continue;
    const elements = await readNodes(db, eq(nodes.projectId, model.id));
    const typeOf = new Map(
      elements.map((element) => {
        const typeId = recordOf(element.data).typeId;
        return [element.id, typeof typeId === "string" ? typeId : undefined] as const;
      }),
    );
    const rows = await db.select({ edge: edges }).from(edges).innerJoin(views, eq(edges.viewId, views.id)).where(eq(views.projectId, model.id));
    for (const { edge } of rows) {
      const data = recordOf(edge.data);
      // An import used to keep `mm:<project>:<id>` of a template's file, which names nothing here.
      if (typeof data.relationId === "string" && data.relationId && !isQualifiedRelationId(data.relationId)) continue;
      const relationId = deriveRelationId(
        graphRelationshipOf(edge),
        typeOf.get(edge.source),
        typeOf.get(edge.target),
        knowledge.relations,
        knowledge.parentMap,
      );
      if (!relationId) continue;
      await db.update(edges).set({ data: { ...data, relationId } }).where(eq(edges.id, edge.id));
      recorded += 1;
    }
  }
  return recorded;
}
