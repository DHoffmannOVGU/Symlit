import { isDeepStrictEqual } from "node:util";
import { isCalculatedKind, withKnownAttributeKinds } from "@shared/attribute-kinds";
import type { ImportWork } from "@shared/import-limits";
import { normalizeMetamodelSetup, openMetamodelSetup } from "@shared/metamodel-setup";
import type { ProjectFile } from "@shared/project-file";
import { relationshipKey } from "@shared/relationship-copies";
import { normalizeRelationship } from "@shared/relationships";
import type { Project } from "@shared/schema";
import { readProjectSheets } from "@shared/sheets";
import { readProjectSymbols } from "@shared/symbols";
import { readValueLists } from "@shared/value-lists";
import { storage } from "../storage";

/*
 * Finds the metamodels of a project file that the user has already (#58), so
 * that an imported model can use them instead of bringing copies along.
 *
 * Ids say nothing here: importing gives everything fresh ones. A metamodel of
 * the user is the file's when it has the same name (apart from a mark such as
 * "(imported)") and defines everything the file's does, the same way. It may
 * define more: what was added since does not get in the way. A description,
 * a symbol or a colour may differ, since they change nothing in a model.
 */

type Data = Record<string, unknown>;
type Bundled = Pick<ProjectFile, "project" | "views" | "patterns">;

interface Element {
  id: string;
  /** The project the element belongs to, when not the diagram's. */
  projectId?: number | null;
  type?: string | null;
  data?: unknown;
}
interface Relationship {
  id?: string;
  source: string;
  target: string;
  edgeType?: string | null;
  data?: unknown;
}
interface Diagram {
  id?: number;
  name: string;
  modelRules?: unknown;
  nodes: Element[];
  edges: Relationship[];
}
interface Content {
  project: { id: number; metamodelSetup?: unknown; symbols?: unknown; sheets?: unknown; valueLists?: unknown; referencedMetamodels?: number[] | null };
  views: Diagram[];
  patterns: Diagram[];
}

/** A metamodel of the user that stands in for one of the file, with what each id of the file is there. */
export interface MatchedMetamodel {
  project: Project;
  elements: Map<string, string>;
  relationships: Map<string, string>;
  patterns: Map<number, number>;
  /** Its diagrams, for what types it has now. */
  views: Diagram[];
}

export interface MetamodelComparison {
  /** The metamodel's id and name in the file. */
  fileId: number;
  name: string;
  match?: MatchedMetamodel;
  /** Why the user's metamodel of this name cannot be used. */
  difference?: string;
}

const asData = (value: unknown): Data => (typeof value === "object" && value !== null ? (value as Data) : {});
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const labelOf = (item: { data?: unknown }) => text(asData(item.data).label);
const quoted = (name: string) => `"${name || "Unnamed"}"`;
const withoutMark = (name: string) => name.trim().replace(/ \(imported(?: \d+)?\)$/, "");

/** How things look, what `description` tells a reader, and in which diagrams a relationship is shown: not what a metamodel defines. */
const LOOK = new Set([
  "description", "icon", "color", "inheritStyle", "_nodeStyle", "strokeWidth", "strokeColor", "lineStyle", "notation",
  "sourceArrow", "targetArrow", "pathType", "animated", "sourceAnchor", "targetAnchor", "route", "copyOf", "ecore",
]);

/** What names a type or a relationship by its id. */
const REFERENCES = new Set(["typeId", "nodeId", "targetType", "relationId", "sourceRelationId", "targetRelationId"]);

/** A difference that rules the user's metamodel out, in words. */
class Difference extends Error {}

/**
 * A value to compare: references without the project and form they are written
 * in (`mm:1:x`, `node:x`, `x`), the file's ids as the ids they have in the
 * user's metamodel, and nothing empty.
 */
function comparable(value: unknown, ids: (id: string) => string, key = ""): unknown {
  if (Array.isArray(value)) return value.map((entry) => comparable(entry, ids, key));
  if (typeof value === "string") {
    const bare = (reference: string) => ids(reference.replace(/^node:/, "").replace(/^mm:\d+:/, ""));
    return REFERENCES.has(key)
      ? bare(value)
      : value.replace(/"(type|rel):([^"]+)"/g, (_all, kind: string, id: string) => `"${kind}:${bare(id)}"`);
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined && entry !== null && entry !== "" && !(Array.isArray(entry) && entry.length === 0))
      .map(([name, entry]) => [name, comparable(entry, ids, name)]),
  );
}

/** A relationship as it is stored; those of a file may be written more loosely. */
const stored = (edge: Relationship): Relationship & { edgeType: string } => ({ ...edge, ...normalizeRelationship(edge) });

/** The diagrams' relationships, one shown in several of them once. */
const relationshipsOf = (diagrams: Diagram[]) =>
  Array.from(
    groupBy(
      diagrams.flatMap((view) => view.edges).map(stored),
      (edge) => (edge.id ? relationshipKey({ id: edge.id, data: edge.data }) : JSON.stringify([edge.source, edge.target, edge.data])),
    ).values(),
  );

function definition(data: unknown, ids: (id: string) => string): { rest: unknown; attributes: Data[] } {
  const { attributes, pattern: _origin, ...rest } = asData(withKnownAttributeKinds(data));
  return {
    rest: comparable(Object.fromEntries(Object.entries(rest).filter(([key]) => !LOOK.has(key))), ids),
    attributes: (Array.isArray(attributes) ? attributes : []).map((attribute) => {
      const { description: _description, ecoreType: _ecoreType, ...content } = asData(attribute);
      // A calculated value follows from the formula.
      if (isCalculatedKind(content.type)) {
        delete content.value;
        delete content.values;
      }
      return comparable(content, ids) as Data;
    }),
  };
}

/** Checks that `theirs` has what `mine` defines; it may have more attributes. */
function requireSameDefinition(what: string, mine: unknown, theirs: unknown, ids: (id: string) => string, work: ImportWork) {
  const [own, other] = [definition(mine, ids), definition(theirs, (id) => id)];
  if (!isDeepStrictEqual(own.rest, other.rest)) throw new Difference(`${what} is defined differently`);
  work.spend(own.attributes.length * other.attributes.length);
  for (const attribute of own.attributes) {
    // Imports keep an attribute's id, and formulas name it by that.
    const found = other.attributes.find((candidate) => (attribute.id ? candidate.id === attribute.id : candidate.name === attribute.name));
    if (!found) throw new Difference(`${what} has no attribute ${quoted(text(attribute.name))}`);
    if (!isDeepStrictEqual(attribute, found)) throw new Difference(`the attribute ${quoted(text(attribute.name))} of ${what} is defined differently`);
  }
}

/** The one item of `candidates` with the key, so that nothing is taken for something else of the same name. */
function only<T>(candidates: Map<string, T[]>, key: string, missing: string, ambiguous: string): T {
  const found = candidates.get(key) ?? [];
  if (found.length === 0) throw new Difference(missing);
  if (found.length > 1) throw new Difference(ambiguous);
  return found[0];
}

function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of Array.from(items)) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

const ownElements = (diagrams: Diagram[], projectId: number) =>
  Array.from(new Map(diagrams.flatMap((view) => view.nodes).filter((node) => (node.projectId ?? projectId) === projectId).map((node) => [node.id, node])).values());

const elementKey = (element: Element) => JSON.stringify([element.type ?? "default", labelOf(element)]);

/** Pairs a set of diagrams' own elements and all their relationships, adding to the ids known so far. */
function pairDiagrams(
  mine: { projectId: number; diagrams: Diagram[] },
  theirs: { projectId: number; diagrams: Diagram[] },
  elements: Map<string, string>,
  relationships: Map<string, string>,
) {
  const candidates = groupBy(ownElements(theirs.diagrams, theirs.projectId), elementKey);
  const own = ownElements(mine.diagrams, mine.projectId);
  const sameName = groupBy(own, elementKey);
  const pairs = own.map((element) => {
    const name = quoted(labelOf(element));
    const ambiguous = `there are several ${name}`;
    if (sameName.get(elementKey(element))!.length > 1) throw new Difference(ambiguous);
    const found = only(candidates, elementKey(element), `it has no ${name}`, ambiguous);
    elements.set(element.id, found.id);
    return { element, found };
  });

  const edgeKey = (edge: Relationship, endOf: (id: string) => string) =>
    JSON.stringify([edge.edgeType, labelOf(edge), endOf(edge.source), endOf(edge.target)]);
  const endOf = (id: string) => elements.get(id) ?? id;
  const labels = new Map(mine.diagrams.flatMap((view) => view.nodes).map((node) => [node.id, labelOf(node)]));
  const nameOf = (edge: Relationship) =>
    `the relationship ${quoted(labelOf(edge) || (edge.edgeType ?? ""))} from ${quoted(labels.get(edge.source) ?? "")} to ${quoted(labels.get(edge.target) ?? "")}`;
  const ownEdges = relationshipsOf(mine.diagrams);
  const sameEdges = groupBy(ownEdges, ([edge]) => edgeKey(edge, endOf));
  const edgeCandidates = groupBy(relationshipsOf(theirs.diagrams), ([edge]) => edgeKey(edge, (id) => id));
  const edgePairs = ownEdges.map((copies) => {
    const [edge] = copies;
    const key = edgeKey(edge, endOf);
    const ambiguous = `there are several of ${nameOf(edge)}`;
    if (sameEdges.get(key)!.length > 1) throw new Difference(ambiguous);
    const [found] = only(edgeCandidates, key, `it does not have ${nameOf(edge)}`, ambiguous);
    const original = relationshipKey({ id: found.id!, data: found.data });
    for (const copy of copies) if (copy.id) relationships.set(copy.id, original);
    return { edge, found };
  });
  return { pairs, edgePairs, nameOf };
}

/** Pairs the ids of a file's metamodel with those of the user's; throws a `Difference` when it does not define the same. */
function compareMetamodels(
  file: Content,
  own: Content,
  known: { projects: Map<number, number>; elements: Map<string, string>; relationships: Map<string, string> },
  work: ImportWork,
): Pick<MatchedMetamodel, "elements" | "relationships" | "patterns"> {
  for (const reference of file.project.referencedMetamodels ?? []) {
    if (!(own.project.referencedMetamodels ?? []).includes(known.projects.get(reference)!)) {
      throw new Difference("it builds on other metamodels");
    }
  }
  // Each of the user's metamodels of the name is gone through as a whole.
  work.spend(10 * (known.elements.size + known.relationships.size));
  for (const { nodes, edges } of [...file.views, ...file.patterns, ...own.views, ...own.patterns]) work.spend(10 * (1 + nodes.length + edges.length));
  const elements = new Map(known.elements);
  const relationships = new Map(known.relationships);
  const patterns = new Map<number, number>();
  const ids = (id: string) => elements.get(id) ?? relationships.get(id) ?? id;

  const ownPatterns = groupBy(own.patterns, (entry) => entry.name);
  const sides = [
    { mine: file.views, theirs: own.views },
    ...file.patterns.map((pattern) => {
      const name = `the pattern ${quoted(pattern.name)}`;
      const found = only(ownPatterns, pattern.name, `it does not have ${name}`, `there are several of ${name}`);
      if (pattern.id !== undefined && found.id !== undefined) patterns.set(pattern.id, found.id);
      return { mine: [pattern], theirs: [found] };
    }),
  ].map(({ mine, theirs }) =>
    pairDiagrams({ projectId: file.project.id, diagrams: mine }, { projectId: own.project.id, diagrams: theirs }, elements, relationships),
  );
  // Every id is known by now: definitions name types, relationships and patterns by it.
  const withPatterns = (data: unknown): unknown => {
    const { companions } = asData(data);
    if (!Array.isArray(companions)) return data;
    return { ...asData(data), companions: companions.map((entry) => ({ ...asData(entry), patternId: patterns.get(Number(asData(entry).patternId)) ?? asData(entry).patternId })) };
  };
  for (const { pairs, edgePairs, nameOf } of sides) {
    for (const { element, found } of pairs) requireSameDefinition(quoted(labelOf(element)), withPatterns(element.data), found.data, ids, work);
    for (const { edge, found } of edgePairs) requireSameDefinition(nameOf(edge), edge.data, found.data, ids, work);
  }

  const rulesOf = (content: Content) => content.views.flatMap((view) => (Array.isArray(view.modelRules) ? view.modelRules.map(asData) : []));
  const ruleContent = ({ id: _id, ...rule }: Data, idOf: (id: string) => string) => comparable(rule, idOf);
  const ownRules = rulesOf(own).map((rule) => ruleContent(rule, (id) => id));
  const fileRules = rulesOf(file);
  work.spend(fileRules.length * ownRules.length);
  for (const rule of fileRules) {
    const wanted = ruleContent(rule, ids);
    if (!ownRules.some((candidate) => isDeepStrictEqual(candidate, wanted))) {
      throw new Difference(`it does not have the rule ${quoted(text(rule.name))} as the file does`);
    }
  }

  // Where it was imported from says nothing about what it offers.
  const setupOf = (content: Content) => {
    const { ecore: _origin, ...offers } = normalizeMetamodelSetup(content.project.metamodelSetup) ?? openMetamodelSetup();
    return offers;
  };
  const [setup, ownSetup] = [setupOf(file), setupOf(own)];
  if (!isDeepStrictEqual(setup, ownSetup)) throw new Difference("it offers other kinds of elements or relationships");
  const requireEntries = <T extends { id: string; name: string }>(what: string, wanted: T[], present: T[]) => {
    for (const entry of wanted) {
      if (!present.some((candidate) => isDeepStrictEqual(comparable(candidate, (id) => id), comparable(entry, ids)))) {
        throw new Difference(`it does not have the ${what} ${quoted(entry.name)} as the file does`);
      }
    }
  };
  requireEntries("symbol", readProjectSymbols(file.project.symbols), readProjectSymbols(own.project.symbols));
  requireEntries("sheet", readProjectSheets(file.project.sheets), readProjectSheets(own.project.sheets));
  requireEntries("list", readValueLists(file.project.valueLists), readValueLists(own.project.valueLists));
  // Only its own: those of the metamodels it builds on are theirs.
  const added = (all: Map<string, string>, before: Map<string, string>) => new Map(Array.from(all).filter(([id]) => !before.has(id)));
  return { elements: added(elements, known.elements), relationships: added(relationships, known.relationships), patterns };
}

async function contentOf(project: Project): Promise<Content> {
  const [views, patterns] = [await storage.getViews(project.id), await storage.getPatterns(project.id)];
  const flows = await storage.getFlows([...views, ...patterns].map((view) => view.id));
  const withFlow = (view: (typeof views)[number]): Diagram => ({ ...view, ...flows.get(view.id)! });
  return { project: { ...project, referencedMetamodels: project.referencedMetamodels as number[] | null }, views: views.map(withFlow), patterns: patterns.map(withFlow) };
}

/**
 * Compares the metamodels a file brings along with those of the user. One that
 * builds on others can only be matched when they are, so they come first.
 */
export async function matchMetamodels(brought: Bundled[], userId: number, work: ImportWork): Promise<MetamodelComparison[]> {
  const entries = brought.filter((entry) => entry.project.projectType === "metamodel");
  if (entries.length === 0) return [];
  const names = new Set(entries.map((entry) => withoutMark(entry.project.name)));
  const own = (await storage.getProjectsByUser(userId))
    .filter((project) => project.projectType === "metamodel" && names.has(withoutMark(project.name)))
    .sort((a, b) => a.id - b.id);

  const contents = new Map<number, Promise<Content>>();
  const load = (project: Project) => {
    if (!contents.has(project.id)) contents.set(project.id, contentOf(project));
    return contents.get(project.id)!;
  };
  const known = { projects: new Map<number, number>(), elements: new Map<string, string>(), relationships: new Map<string, string>() };
  const result = new Map<number, MetamodelComparison>();
  const compare = async (entry: Bundled): Promise<void> => {
    const { id: fileId, name } = entry.project;
    if (result.has(fileId)) return;
    result.set(fileId, { fileId, name });
    const references = entry.project.referencedMetamodels ?? [];
    for (const reference of references) {
      const base = entries.find((candidate) => candidate.project.id === reference);
      if (base) await compare(base);
    }
    // The one of the very same name first, then the oldest.
    const candidates = own.filter((project) => withoutMark(project.name) === withoutMark(name));
    candidates.sort((a, b) => Number(b.name === name) - Number(a.name === name));
    let difference: string | undefined;
    for (const project of candidates) {
      if (references.some((reference) => !known.projects.has(reference))) {
        difference ??= "it builds on a metamodel that is not the same";
        break;
      }
      const content = await load(project);
      try {
        const ids = compareMetamodels({ project: entry.project, views: entry.views, patterns: entry.patterns ?? [] }, content, known, work);
        known.projects.set(fileId, project.id);
        ids.elements.forEach((id, key) => known.elements.set(key, id));
        ids.relationships.forEach((id, key) => known.relationships.set(key, id));
        result.set(fileId, { fileId, name, match: { ...ids, project, views: content.views } });
        return;
      } catch (error) {
        if (!(error instanceof Difference)) throw error;
        difference ??= error.message;
      }
    }
    if (difference) result.set(fileId, { fileId, name, difference });
  };
  for (const entry of entries) await compare(entry);
  return entries.map((entry) => result.get(entry.project.id)!);
}
