/*
 * What a project file holds, without what differs between a project and a
 * copy of it: ids (renumbered in the order they appear), dates and the owner.
 * Two files with the same content compare equal with `assert.deepEqual`, and
 * anything a copy, an import or a backup loses or changes shows as a difference:
 * an attribute value, a unit, a label, a position, a style, a rule, a pattern.
 */

// Parsed JSON of any shape: this helper walks whatever a file holds.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface ProjectContentOptions {
  /** Compare the projects' names too (default). A duplicate is named "Copy of …": pass false. */
  names?: boolean;
}

/** Left out everywhere: when and for whom a row was stored. */
const DROPPED = new Set(["createdAt", "updatedAt", "generatedAt", "userId", "revision", "templateId", "projectName", "ownedByProject"]);
/** Keys that hold the id of a diagram or pattern. */
const VIEW_ID_KEYS = new Set(["viewId", "parentViewId", "patternId"]);
const IMPORT_MARK = / \(imported(?: \d+)?\)$/;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const text = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value));

/**
 * The content of a project file (`POST /api/projects/:id/export` as JSON) or
 * of a workspace backup.
 */
export function projectContent(file: Json, options: ProjectContentOptions = {}): Json {
  const copy: Json = structuredClone(file);
  const entries: Json[] = Array.isArray(copy.projects) ? copy.projects : [...(copy.referencedMetamodels ?? []), copy];

  const projectTokens = new Map<number, string>();
  const projectToken = (id: number) => {
    if (!projectTokens.has(id)) projectTokens.set(id, `project#${projectTokens.size + 1}`);
    return projectTokens.get(id)!;
  };
  const viewTokens = new Map<number, string>();
  const viewToken = (id: number) => {
    if (!viewTokens.has(id)) viewTokens.set(id, `diagram#${viewTokens.size + 1}`);
    return viewTokens.get(id)!;
  };
  const stringTokens = new Map<string, string>();
  const stringToken = (id: string, kind: string) => {
    if (!stringTokens.has(id)) stringTokens.set(id, `${kind}#${stringTokens.size + 1}`);
    return stringTokens.get(id)!;
  };

  // Ids are numbered in a fixed order: projects as listed, their diagrams and
  // patterns as listed, elements by what they are and where they stand,
  // relationships by what they connect.
  for (const entry of entries) projectToken(entry.project.id);
  const diagramsOf = (entry: Json): Json[] => [...(entry.views ?? []), ...(entry.patterns ?? [])];
  for (const entry of entries) {
    for (const view of diagramsOf(entry)) {
      if (typeof view.id === "number") viewToken(view.id);
      const nodeKey = (node: Json) =>
        [text(node.data?.label), text(node.type), text(node.position?.x), text(node.position?.y), text(node.data?.type)].join("\u0000");
      view.nodes = [...(view.nodes ?? [])].sort((a: Json, b: Json) => (nodeKey(a) < nodeKey(b) ? -1 : nodeKey(a) > nodeKey(b) ? 1 : 0));
      for (const node of view.nodes) stringToken(node.id, "element");
    }
  }
  for (const entry of entries) {
    for (const view of diagramsOf(entry)) {
      const edgeKey = (edge: Json) =>
        [
          stringTokens.get(edge.source) ?? edge.source,
          stringTokens.get(edge.target) ?? edge.target,
          text(edge.data?.label),
          text(edge.edgeType),
          text(edge.sourceHandle),
          text(edge.targetHandle),
        ].join("\u0000");
      view.edges = [...(view.edges ?? [])].sort((a: Json, b: Json) => (edgeKey(a) < edgeKey(b) ? -1 : edgeKey(a) > edgeKey(b) ? 1 : 0));
      for (const edge of view.edges) if (edge.id) stringToken(edge.id, "relationship");
    }
  }

  const walk = (value: Json, key?: string): Json => {
    if (Array.isArray(value)) {
      if (key === "referencedMetamodels" && value.every((item) => typeof item === "number")) return value.map(projectToken);
      return value.map((item) => walk(item));
    }
    if (value && typeof value === "object") {
      const isProject = entries.some((entry) => entry.project === value);
      const isDiagram = entries.some((entry) => diagramsOf(entry).includes(value));
      const result: Json = {};
      for (const [name, inner] of Object.entries(value)) {
        if (DROPPED.has(name)) continue;
        if (isProject && name === "id") result.id = projectToken(inner as number);
        else if (isProject && name === "name") {
          if (options.names !== false) result.name = String(inner).replace(IMPORT_MARK, "");
        } else if (isDiagram && name === "id") result.id = viewToken(inner as number);
        else result[name] = walk(inner, name);
      }
      return result;
    }
    if (typeof value === "number" && key === "projectId") return projectToken(value);
    if (typeof value === "number" && key && VIEW_ID_KEYS.has(key)) return viewToken(value);
    return value;
  };
  const { export: _export, ...rest } = walk(copy);

  // Ids inside texts: a type as `mm:<project>:<element>`, a formula's `rel:<relationship>`,
  // the element a relationship ends at, the relationship a copy stands for.
  let json = JSON.stringify(rest);
  const ids = Array.from(stringTokens.keys()).sort((a, b) => b.length - a.length);
  if (ids.length > 0) {
    json = json.replace(new RegExp(ids.map(escapeRegExp).join("|"), "g"), (id) => stringTokens.get(id)!);
  }
  json = json.replace(/mm:(\d+):/g, (_match, id: string) => `mm:${projectToken(Number(id))}:`);
  return JSON.parse(json);
}

/**
 * A project as it is stored, read through the API and shaped like a project
 * file: its details, its diagrams with their elements and relationships, and
 * its own patterns. `get` answers a GET with the parsed JSON. With
 * `withMetamodels`, the metamodels it uses come along as in a file exported
 * with them, so that a copy made together with its metamodels compares equal.
 *
 * Read from what is stored and not from an export, so that something an export
 * leaves out shows too when a copy made from it is compared with the original.
 */
export async function storedProject(
  get: (path: string) => Promise<Json>,
  projectId: number,
  options: { withMetamodels?: boolean } = {},
): Promise<Json> {
  const withFlow = async (view: Json) => {
    const { nodes, edges } = await get(`/api/views/${view.id}/flow`);
    return { ...view, nodes, edges };
  };
  const project = await get(`/api/projects/${projectId}`);
  const views = await Promise.all(((await get(`/api/projects/${projectId}/views`)) as Json[]).map(withFlow));
  const own = ((await get(`/api/projects/${projectId}/patterns`)) as Json[]).filter((pattern) => pattern.ownedByProject !== false);
  const patterns = await Promise.all(own.map(withFlow));
  if (!options.withMetamodels) return { project, views, patterns };
  const referencedMetamodels: Json[] = [];
  const seen = new Set<number>([projectId]);
  const queue: number[] = [...(project.referencedMetamodels ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const metamodel = await storedProject(get, id);
    referencedMetamodels.push(metamodel);
    queue.push(...(metamodel.project.referencedMetamodels ?? []));
  }
  return { project, views, patterns, referencedMetamodels };
}
