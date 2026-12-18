import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  EQUIVALENCE_EDGE_TYPE,
  conceptRelationshipsOf,
  correspondencesFrom,
  counterpartOf,
  equivalencePairsOf,
  relationCorrespondencesFrom,
  type ConceptRelationships,
  type EquivalentConcept,
} from "@shared/equivalence";
import { edges, nodes, projects, views } from "@shared/schema";
import { db } from "../db";

/*
 * The concepts a metamodel concept is "Same as", wherever that relationship
 * was drawn: in its own metamodel or in another one of the same user (a
 * metamodel that places it as a reference). This is how both ends know of
 * each other, even when only one metamodel holds the relationship.
 */

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const attributesOf = (data: unknown) => {
  const raw = recordOf(data).attributes;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((attribute) => {
    const { id, name } = recordOf(attribute);
    return typeof id === "string" && typeof name === "string" && name.trim() ? [{ id, name: name.trim() }] : [];
  });
};

export async function findEquivalents(nodeId: string, userId: number): Promise<EquivalentConcept[]> {
  const rows = await db
    .select({ edge: edges, view: views, project: projects })
    .from(edges)
    .innerJoin(views, eq(edges.viewId, views.id))
    .innerJoin(projects, eq(views.projectId, projects.id))
    .where(
      and(
        eq(edges.edgeType, EQUIVALENCE_EDGE_TYPE),
        or(eq(edges.source, nodeId), eq(edges.target, nodeId)),
        eq(projects.userId, userId),
        eq(views.viewType, "view"),
      ),
    );
  if (rows.length === 0) return [];

  const counterpartIds = Array.from(new Set(rows.map(({ edge }) => counterpartOf(edge, nodeId))));
  const counterparts = await db
    .select({ node: nodes, project: projects })
    .from(nodes)
    .innerJoin(projects, eq(nodes.projectId, projects.id))
    .where(and(inArray(nodes.id, counterpartIds), eq(projects.userId, userId)));
  const counterpartById = new Map(counterparts.map((row) => [row.node.id, row]));

  return rows
    .flatMap(({ edge, view, project }): EquivalentConcept[] => {
      const other = counterpartById.get(counterpartOf(edge, nodeId));
      // A relationship from a concept to itself says nothing.
      if (!other || other.node.id === nodeId) return [];
      const label = recordOf(edge.data).label;
      const otherLabel = recordOf(other.node.data).label;
      return [
        {
          edgeId: edge.id,
          viewId: view.id,
          viewName: view.name,
          projectId: project.id,
          projectName: project.name,
          ...(typeof label === "string" && label.trim() ? { label: label.trim() } : {}),
          counterpart: {
            id: other.node.id,
            label: typeof otherLabel === "string" && otherLabel.trim() ? otherLabel : other.node.id,
            projectId: other.project.id,
            projectName: other.project.name,
            attributes: attributesOf(other.node.data),
          },
          correspondences: correspondencesFrom(edge, nodeId),
          relationCorrespondences: relationCorrespondencesFrom(edge, nodeId),
        },
      ];
    })
    .sort((a, b) => a.counterpart.projectName.localeCompare(b.counterpart.projectName) || a.counterpart.label.localeCompare(b.counterpart.label));
}

/**
 * The metamodel relationships of a concept (its own and its supertypes'),
 * from every diagram of the user's metamodels, and which concepts are said
 * to be the same: what pairing relationships on a Same as needs to know
 * about the concept at the other end, whose metamodel is not the open one.
 */
export async function findConceptRelationships(nodeId: string, userId: number): Promise<ConceptRelationships> {
  const metamodel = and(eq(projects.userId, userId), eq(projects.projectType, "metamodel"));
  // Every element and relationship of every metamodel of the user is read, so
  // only what conceptRelationshipsOf looks at is fetched: not whole `data`
  // (attributes, styles, uploaded symbols), which is most of a row.
  const [edgeRows, nodeRows] = await Promise.all([
    db
      .select({
        id: edges.id,
        source: edges.source,
        target: edges.target,
        edgeType: edges.edgeType,
        viewId: edges.viewId,
        label: sql<unknown>`${edges.data} -> 'label'`,
      })
      .from(edges)
      .innerJoin(views, eq(edges.viewId, views.id))
      .innerJoin(projects, eq(views.projectId, projects.id))
      .where(and(metamodel, eq(views.viewType, "view"))),
    db
      .select({ id: nodes.id, label: sql<unknown>`${nodes.data} -> 'label'`, typeId: sql<unknown>`${nodes.data} -> 'typeId'` })
      .from(nodes)
      .innerJoin(projects, eq(nodes.projectId, projects.id))
      .where(metamodel),
  ]);
  const allEdges = edgeRows.map(({ label, ...edge }) => ({ ...edge, data: { label } }));
  const allNodes = nodeRows.map(({ id, label, typeId }) => ({ id, data: { label, typeId } }));
  return {
    relationships: conceptRelationshipsOf(nodeId, allNodes, allEdges),
    sameAs: equivalencePairsOf(allEdges),
  };
}
