/**
 * EXPERIMENT (creative experiment 6): "these look alike".
 * Read only. Both routes start with /api/projects/:id, so they are checked for
 * ownership like every project route (server/auth.ts). Saving a proposed
 * pattern goes through the ordinary pattern route (api.patterns.create).
 */
import type { Express } from "express";
import { graphFromFlows } from "@shared/related-formula";
import { alikeTypes, lookAlike, patternNameOf, usualStructure, type AlikeOptions, type TypeLikeness } from "@shared/look-alike";
import { PATTERN_NAME_PLACEHOLDER } from "@shared/patterns";
import { metamodelKnowledge } from "../services/relationship-links";
import { storage } from "../storage";

type Data = Record<string, unknown>;
const recordOf = (value: unknown): Data => (value && typeof value === "object" ? (value as Data) : {});

async function read(projectId: number) {
  const data = await storage.getProjectExportData(projectId);
  // A pattern's elements are a template, not part of the model.
  const views = data.views.filter((view) => view.viewType !== "pattern");
  const graph = graphFromFlows(views);
  const referenced = (data.project.referencedMetamodels as number[] | null) ?? [];
  const knowledge = data.project.projectType === "instance" ? await metamodelKnowledge(referenced) : null;
  const options: AlikeOptions = knowledge
    ? {
        parents: knowledge.parentMap,
        typeNames: knowledge.typeNames,
        relationEnds: new Map(knowledge.relations.map((relation) => [relation.id, { sourceTypeId: relation.sourceTypeId, targetTypeId: relation.targetTypeId }])),
      }
    : {};
  return { project: data.project, views, graph, options, types: lookAlike(graph, options) };
}

/** A stored element's data with its entered values taken out, except those in `keep` (attribute names, lower case). */
function withoutValues(data: unknown, keep: Set<string> = new Set()): Data {
  const record = recordOf(data);
  if (!Array.isArray(record.attributes)) return { ...record };
  return {
    ...record,
    attributes: (record.attributes as Data[]).map((attribute) => {
      const name = typeof attribute.name === "string" ? attribute.name.trim().toLowerCase() : "";
      const calculated = attribute.type === "related" || attribute.type === "derived" || (typeof attribute.formula === "string" && attribute.formula.trim() !== "");
      return calculated || keep.has(name) ? attribute : { ...attribute, value: "" };
    }),
  };
}

/** The usual shape of a type as the body of a new pattern (api.patterns.create). */
function patternOf(state: Awaited<ReturnType<typeof read>>, likeness: TypeLikeness) {
  const structure = usualStructure(state.graph, likeness, state.options);
  const stored = new Map<string, { id: string; type: string; data: unknown }>();
  for (const view of state.views) for (const node of view.nodes) if (!stored.has(node.id)) stored.set(node.id, node);
  const edges = new Map<string, (typeof state.views)[number]["edges"][number]>();
  for (const view of state.views) for (const edge of view.edges) if (!edges.has(edge.id)) edges.set(edge.id, edge);

  const root = stored.get(structure.rootId);
  if (!root) return null;
  const rootName = String(recordOf(root.data).label ?? "");
  const same = new Set(likeness.findings.flatMap((finding) => (finding.kind === "same-value" ? [finding.attribute.toLowerCase()] : [])));

  // The root in the middle; what points at it on the left, what it points at on the right.
  const relationships = structure.relationships.map((index) => state.graph.relationships[index]);
  const left = new Set(relationships.filter((relationship) => relationship.target === structure.rootId).map((relationship) => relationship.source));
  const members = [...structure.copies, ...structure.slots];
  let leftRow = 0;
  let rightRow = 0;
  const leftCount = members.filter((id) => left.has(id)).length;
  const rightCount = members.length - leftCount;
  const place = (id: string) => {
    const onLeft = left.has(id);
    const row = onLeft ? leftRow++ : rightRow++;
    const rows = onLeft ? leftCount : rightCount;
    return { x: onLeft ? -420 : 420, y: (row - (rows - 1) / 2) * 170 };
  };

  const nodes = [
    { nodeId: root.id, type: root.type, position: { x: 0, y: 0 }, data: { ...withoutValues(root.data, same), label: PATTERN_NAME_PLACEHOLDER } },
    ...structure.copies.flatMap((id) => {
      const node = stored.get(id);
      if (!node) return [];
      const label = String(recordOf(node.data).label ?? "");
      return [{ nodeId: id, type: node.type, position: place(id), data: { ...recordOf(node.data), label: patternNameOf(label, rootName, PATTERN_NAME_PLACEHOLDER) } }];
    }),
    ...structure.slots.flatMap((id) => {
      const node = stored.get(id);
      if (!node) return [];
      const typeName = String(recordOf(node.data).type ?? node.type);
      // A slot is bound to an element that is already there: it brings no values of its own.
      return [{ nodeId: id, type: node.type, position: place(id), data: { ...withoutValues(node.data), label: typeName, slot: { label: typeName } } }];
    }),
  ];
  const inPattern = new Set(nodes.map((node) => node.nodeId));
  const patternEdges = relationships.flatMap((relationship) => {
    const edge = relationship.id ? edges.get(relationship.id) : undefined;
    if (!edge || !inPattern.has(edge.source) || !inPattern.has(edge.target)) return [];
    return [{ source: edge.source, target: edge.target, edgeType: edge.edgeType, data: edge.data }];
  });
  const nameOf = (id: string) => String(recordOf(stored.get(id)?.data).label ?? "");
  return {
    body: {
      name: `${likeness.type} as usual`,
      description: `What ${likeness.elements} elements of the type ${likeness.type} mostly have, taken from "${rootName}".`,
      nodes,
      edges: patternEdges,
    },
    from: rootName,
    copies: structure.copies.map(nameOf),
    slots: structure.slots.map((id) => String(recordOf(stored.get(id)?.data).type ?? "")),
  };
}

export function registerLookAlikeRoutes(app: Express) {
  const guarded = (answer: (projectId: number, query: Record<string, unknown>) => Promise<unknown>) =>
    async (req: { params: { id: string }; query: Record<string, unknown> }, res: { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void }) => {
      try {
        res.json(await answer(Number(req.params.id), req.query));
      } catch (err) {
        if (err instanceof Error && err.message === "Project not found") return res.status(404).json({ message: "Project not found" });
        console.error("Failed to compare the elements:", err);
        res.status(500).json({ message: "The elements could not be compared." });
      }
    };

  /** Every type with at least three elements compared within itself, and the types that look alike. */
  app.get(
    "/api/projects/:id/alike",
    guarded(async (projectId) => {
      const state = await read(projectId);
      // The first diagram an element is drawn in, to open it from the page.
      const viewOf: Record<string, number> = {};
      for (const view of state.views) for (const node of view.nodes) if (!(node.id in viewOf)) viewOf[node.id] = view.id;
      const patterns: Record<string, { from: string; copies: string[]; slots: string[] } | null> = {};
      for (const likeness of state.types) {
        const pattern = patternOf(state, likeness);
        patterns[likeness.key] = pattern && pattern.copies.length + pattern.slots.length > 0 ? { from: pattern.from, copies: pattern.copies, slots: pattern.slots } : null;
      }
      return {
        project: { id: state.project.id, name: state.project.name },
        elements: state.graph.elements.length,
        types: state.types,
        pairs: alikeTypes(state.graph, state.options),
        patterns,
        views: viewOf,
      };
    }),
  );

  /** The usual shape of one type as a pattern, ready to be saved: ?type=<key>. */
  app.get(
    "/api/projects/:id/alike/pattern",
    guarded(async (projectId, query) => {
      const state = await read(projectId);
      const likeness = state.types.find((entry) => entry.key === String(query.type ?? ""));
      return { pattern: likeness ? (patternOf(state, likeness)?.body ?? null) : null };
    }),
  );
}
