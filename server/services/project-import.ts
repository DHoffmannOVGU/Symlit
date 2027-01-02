import { withKnownAttributeKinds } from "@shared/attribute-kinds";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { normalizeMetamodelSetup } from "@shared/metamodel-setup";
import { isWorkspaceBackup, projectFileSchema, workspaceBackupSchema, type ProjectFile } from "@shared/project-file";
import { readProjectSymbols } from "@shared/symbols";
import { readValueLists } from "@shared/value-lists";
import { readProjectSheets } from "@shared/sheets";
import { readBalanceSpaces } from "@shared/balance-spaces";
import { isQualifiedRelationId, metaRelationIdOf, normalizeRelationship } from "@shared/relationships";
import { readRelationCorrespondences } from "@shared/equivalence";
import { edges, nodes, nodeViews, projects, views, type Project } from "@shared/schema";
import type { ModelRule } from "@shared/contracts";
import { remapRuleIds } from "@shared/rule-text";
import { getTypeAncestors, qualifiedTypeId, typeParentMap } from "@shared/metamodel-inheritance";
import { linkedToTypeAttributes, missingTypeAttributeCopies } from "@shared/type-attributes";
import { ImportWork, megabytesOf, sizeProblem } from "@shared/import-limits";
import { db } from "../db";
import { chunks } from "./chunks";
import { matchMetamodels, type MatchedMetamodel, type MetamodelComparison } from "./metamodel-match";

/*
 * Imports a Symlit project file (docs/decisions/project-templates.md):
 * every project in the bundle is created in one transaction, with fresh ids.
 * Everything that points at something else in the file is rewired to the
 * new ids: metamodel references, element types (`mm:<project>:<element>`),
 * metamodel elements placed in instance diagrams, nesting, relationships,
 * model rules and pattern origins. An element that appears in several
 * diagrams stays one element.
 */

export class ProjectFileError extends Error {
  readonly status = 400;
}

export interface ImportOptions {
  userId: number;
  /** Recorded on every created project (where it came from). */
  templateId?: string | null;
  /** Overrides for the main project (the one the file is about). */
  main?: { name?: string };
  /**
   * Metamodels outside the file that the imported projects may keep
   * referencing as they are (duplicating a model keeps using its metamodels).
   * The caller checks that the user may use them. Their elements placed in
   * the file's diagrams stay the existing elements.
   */
  existingMetamodels?: number[];
  /**
   * Marks a created project whose name the user's projects already have
   * "(imported)", or "(imported 2)" and so on, so that the two can be told
   * apart. A name given in `main` is kept as it is.
   */
  markTakenNames?: boolean;
  /**
   * Metamodels the user has already, defined as the file's are, take the place
   * of those the file brings along (#58, `matchMetamodels`). Not for a
   * workspace backup, which restores what it holds.
   */
  useOwnMetamodels?: boolean;
}

/** `name`, or the first of "name (imported)", "name (imported 2)", … that is not taken. `tried`: the attempts before, by name. */
export function freeImportedName(name: string, taken: Set<string>, tried = new Map<string, number>()): string {
  if (!taken.has(name)) return name;
  for (let attempt = (tried.get(name) ?? 0) + 1; ; attempt += 1) {
    const candidate = `${name} (imported${attempt === 1 ? "" : ` ${attempt}`})`;
    if (taken.has(candidate)) continue;
    tried.set(name, attempt);
    return candidate;
  }
}

export interface ImportResult {
  /** The main project. */
  project: Project;
  /** Its first diagram, if any. */
  firstViewId: number | null;
  /** The user's metamodels the imported projects use instead of the file's. */
  usedMetamodels: Project[];
  /** All created projects, keyed by their id in the file. */
  projects: Map<number, Project>;
  /** The first diagram of each created project, keyed by its id in the file. */
  firstViewIds: Map<number, number | null>;
}

type Bundled = Pick<ProjectFile, "project" | "views" | "patterns">;
type FileView = ProjectFile["views"][number];

/** Stands for a project that is not in the file; its ids there are positive. */
const OUTSIDE_FILE = -1;

/**
 * A metamodel of the user written with the ids the file has for it, so that
 * the file's elements get what their types have there now. What the file does
 * not know keeps its id.
 */
function asInFile(fileId: number, { views }: MatchedMetamodel, reused: Map<number, MatchedMetamodel>) {
  // A type it shows from another of these metamodels has that one's ids in the file (#684).
  const idInFile = new Map(Array.from(reused.values()).flatMap(({ elements }) => Array.from(elements, ([id, own]) => [own, id] as const)));
  const fileIds = new Map(Array.from(reused, ([id, { project }]) => [project.id, id]));
  const inFile = (id: string) => idInFile.get(id) ?? id;
  // Other projects' ids here say nothing in the file, where the same number can be another project.
  const ownerInFile = (projectId: number | null | undefined) => fileIds.get(projectId ?? -1) ?? OUTSIDE_FILE;
  return {
    project: { id: fileId, projectType: "metamodel" as const },
    views: views.map((view) => ({
      nodes: view.nodes.map((node) => {
        const data = (node.data ?? {}) as Record<string, unknown>;
        const typeId = typeof data.typeId === "string" ? data.typeId.replace(/^mm:(\d+):(.+)$/, (_all, owner: string, id: string) => `mm:${ownerInFile(Number(owner))}:${inFile(id)}`) : undefined;
        return { id: inFile(node.id), projectId: ownerInFile(node.projectId), data: { ...data, ...(typeId === undefined ? {} : { typeId }) } };
      }),
      edges: view.edges.map((edge) => ({ edgeType: edge.edgeType, source: inFile(edge.source), target: inFile(edge.target) })),
    })),
  };
}

/** Reads a file into its projects, metamodels first, and the main one among them. */
function readBundle(raw: unknown): { isBackup: boolean; bundle: Bundled[]; file: Bundled } {
  // A workspace backup holds every project of a workspace, each once (#84).
  const isBackup = isWorkspaceBackup(raw);
  const parsed = isBackup ? workspaceBackupSchema.safeParse(raw) : projectFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ProjectFileError(`Not a valid ${isBackup ? "workspace backup" : "project file"}: ${issue.path.join(".")} ${issue.message}`);
  }
  if ("projects" in parsed.data) {
    // The main project is the first model (or the first metamodel).
    const all = parsed.data.projects;
    return {
      isBackup,
      bundle: [...all.filter((entry) => entry.project.projectType === "metamodel"), ...all.filter((entry) => entry.project.projectType !== "metamodel")],
      file: all.find((entry) => entry.project.projectType !== "metamodel") ?? all[0],
    };
  }
  // Referenced metamodels first, so they exist when the main project refers to them.
  return { isBackup, bundle: [...(parsed.data.referencedMetamodels ?? []), parsed.data], file: parsed.data };
}

/** The projects' sizes in megabytes, by their id in the file; refuses one that is too large. */
function checkSizes(bundle: Bundled[]): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const entry of bundle) {
    const size = megabytesOf([entry.views, entry.patterns]);
    sizes.set(entry.project.id, size);
    const problem = sizeProblem(entry.project.name, size);
    if (problem) throw new ProjectFileError(problem);
  }
  return sizes;
}

const newWork = () => new ImportWork((message) => new ProjectFileError(message));

/** The metamodels a file brings along, compared with those the user has (#58). A backup's are always restored. */
export async function compareFileMetamodels(raw: unknown, userId: number): Promise<MetamodelComparison[]> {
  const { isBackup, bundle, file } = readBundle(raw);
  if (isBackup) return [];
  checkSizes(bundle);
  return matchMetamodels(bundle.filter((entry) => entry !== file), userId, newWork());
}

export async function importProjectFile(raw: unknown, options: ImportOptions): Promise<ImportResult> {
  const { isBackup, bundle: inFile, file } = readBundle(raw);
  const sizes = checkSizes(inFile);
  const work = newWork();
  const projectNames = new Map(inFile.map((entry) => [entry.project.id, entry.project.name]));
  const fileProjectIds = new Set(inFile.map((entry) => entry.project.id));
  if (fileProjectIds.size !== inFile.length) {
    throw new ProjectFileError("A project appears twice in the file");
  }
  const kindOf = new Map(inFile.map((entry) => [entry.project.id, entry.project.projectType]));
  const existing = new Set(options.existingMetamodels ?? []);
  for (const id of Array.from(existing)) {
    if (fileProjectIds.has(id)) existing.delete(id);
  }
  for (const { project } of inFile) {
    for (const ref of project.referencedMetamodels ?? []) {
      if (kindOf.get(ref) !== "metamodel" && !existing.has(ref)) {
        throw new ProjectFileError(
          `"${project.name}" references a metamodel that is not in the file`,
        );
      }
    }
  }

  // The user's metamodels that take the place of the file's, by their id in the file.
  const reused = new Map<number, MatchedMetamodel>();
  if (options.useOwnMetamodels && !isBackup) {
    for (const { fileId, match } of await matchMetamodels(inFile.filter((entry) => entry !== file), options.userId, work)) {
      if (match) reused.set(fileId, match);
    }
  }
  const bundle = inFile.filter((entry) => !reused.has(entry.project.id));

  // Elements: one fresh id per element id in the file. Ids are global, so an
  // element shown in several diagrams (or a metamodel element placed in an
  // instance diagram) is the same element everywhere.
  const elementIds = new Map<string, string>();
  const elementOwner = new Map<string, number>();
  // What names an element of such a metamodel follows it there.
  for (const [fileId, { elements }] of Array.from(reused)) {
    for (const [id, own] of Array.from(elements)) {
      elementIds.set(id, own);
      elementOwner.set(id, fileId);
    }
  }
  const elementRecord = new Map<string, { type: string; data: Record<string, unknown> }>();
  const recordedFromOwner = new Set<string>();
  const diagramsOf = (entry: Bundled) => [...entry.views, ...(entry.patterns ?? [])];
  // A kind written in other words ("text") is the one it means (#196).
  for (const view of bundle.flatMap(diagramsOf)) {
    for (const node of view.nodes) node.data = withKnownAttributeKinds(node.data);
    for (const edge of view.edges) edge.data = withKnownAttributeKinds(edge.data);
  }
  for (const entry of bundle) {
    for (const view of diagramsOf(entry)) {
      for (const node of view.nodes) {
        const owner = node.projectId ?? entry.project.id;
        if (existing.has(owner)) {
          // An element of an existing metamodel: placed, not copied.
          elementIds.set(node.id, node.id);
          elementOwner.set(node.id, owner);
          continue;
        }
        const inOwn = reused.get(owner)?.elements.get(node.id);
        if (inOwn !== undefined) {
          elementIds.set(node.id, inOwn);
          elementOwner.set(node.id, owner);
          continue;
        }
        if (!fileProjectIds.has(owner) || reused.has(owner)) {
          throw new ProjectFileError(`Element ${node.id} belongs to a project that is not in the file`);
        }
        const known = elementOwner.get(node.id);
        if (known !== undefined && known !== owner) {
          throw new ProjectFileError(`Element ${node.id} is claimed by two projects`);
        }
        elementOwner.set(node.id, owner);
        if (!elementIds.has(node.id)) elementIds.set(node.id, `node_${randomUUID()}`);
        // The owner's own diagrams hold the element's data. An element shown
        // in several of them is the same everywhere: its first occurrence
        // there is taken, so a later, shorter one does not strip it.
        const fromOwner = owner === entry.project.id;
        if (!elementRecord.has(node.id) || (fromOwner && !recordedFromOwner.has(node.id))) {
          elementRecord.set(node.id, { type: node.type ?? "default", data: node.data ?? {} });
          if (fromOwner) recordedFromOwner.add(node.id);
        }
      }
    }
  }

  // The types of the file's metamodels, by `mm:<project>:<element>` as a
  // model's element names its type, with their attributes and supertypes:
  // an element imported without its type's attributes gets them (#52), and
  // those it has are tied to the type's (#308).
  const typeAttributes = new Map<string, unknown>();
  const typeEdges: Array<{ edgeType: string; sourceTypeId: string; targetTypeId: string }> = [];
  const typeNodes: Array<{ id: string; data: { typeId?: string | null } }> = [];
  for (const entry of [...Array.from(reused, ([fileId, match]) => asInFile(fileId, match, reused)), ...bundle]) {
    if (entry.project.projectType !== "metamodel") continue;
    const key = (id: string) => `mm:${entry.project.id}:${id}`;
    for (const view of entry.views) {
      // A type shown from a metamodel this one builds on is that metamodel's (#684).
      const shownFrom = new Map(view.nodes.map((node) => [node.id, `mm:${node.projectId ?? entry.project.id}:${node.id}`]));
      const end = (id: string) => shownFrom.get(id) ?? key(id);
      for (const node of view.nodes) {
        if ((node.projectId ?? entry.project.id) !== entry.project.id) continue;
        const data = (node.data ?? {}) as { attributes?: unknown; typeId?: unknown };
        if (!typeAttributes.has(key(node.id))) typeAttributes.set(key(node.id), data.attributes);
        if (typeof data.typeId === "string" && data.typeId) {
          typeNodes.push({ id: key(node.id), data: { typeId: qualifiedTypeId(data.typeId, entry.project.id) } });
        }
      }
      for (const edge of view.edges) {
        typeEdges.push({ edgeType: edge.edgeType ?? "", sourceTypeId: end(edge.source), targetTypeId: end(edge.target) });
      }
    }
  }
  const typeParents = typeParentMap(typeEdges, typeNodes);
  // The copies can make a small file a large project: what they add counts too.
  const costOfType = new Map<string, number>();
  const spendOn = (typeId: string) => {
    let cost = costOfType.get(typeId);
    if (cost === undefined) {
      const ancestors = Array.from(getTypeAncestors(typeId, typeParents));
      cost = ancestors.reduce((sum, ancestor) => {
        const attributes = typeAttributes.get(ancestor);
        return sum + 4 + (Array.isArray(attributes) ? attributes.length : 0);
      }, 0);
      costOfType.set(typeId, cost);
    }
    work.spend(cost);
  };
  const grownSizes = new Map<number, number>();
  for (const [fileId, record] of Array.from(elementRecord)) {
    const owner = elementOwner.get(fileId)!;
    if (kindOf.get(owner) !== "instance") continue;
    const typeId = record.data.typeId;
    if (typeof typeId !== "string" || !typeAttributes.has(typeId)) continue;
    spendOn(typeId);
    const linked = linkedToTypeAttributes(record.data.attributes, typeId, typeAttributes, typeParents);
    const copies = missingTypeAttributeCopies(linked, typeId, typeAttributes, typeParents);
    if (copies.length === 0 && linked === record.data.attributes) continue;
    if (copies.length > 0) {
      const size = (grownSizes.get(owner) ?? sizes.get(owner)!) + megabytesOf(copies);
      grownSizes.set(owner, size);
      const problem = sizeProblem(projectNames.get(owner)!, size);
      if (problem) throw new ProjectFileError(problem);
    }
    record.data = { ...record.data, attributes: [...(Array.isArray(linked) ? linked : []), ...copies] };
  }

  // Relationships get new ids too. What names one by its id (a Related
  // Formula's or a rule's `"rel:<id>"`, the metamodel relationship a model's
  // relationship records) follows it; an id outside the file stays.
  const relationshipIds = new Map<string, string>(Array.from(reused.values()).flatMap(({ relationships }) => Array.from(relationships)));
  for (const entry of bundle) {
    for (const view of diagramsOf(entry)) {
      for (const edge of view.edges) if (edge.id) relationshipIds.set(edge.id, `edge_${randomUUID()}`);
    }
  }
  const remapRelationship = (id: string) => relationshipIds.get(metaRelationIdOf(id)) ?? id;
  /**
   * The metamodel relationship a relationship records, or undefined when it
   * names the one of a metamodel that is not in the file: without a record it
   * is worked out from the types and the name, a wrong one hides it from formulas.
   */
  const remapRelationId = (id: string) => {
    const mapped = remapRelationship(id);
    return isQualifiedRelationId(mapped) ? undefined : mapped;
  };
  const remapFormulas = (data: Record<string, unknown>): Record<string, unknown> =>
    Array.isArray(data.attributes)
      ? {
          ...data,
          attributes: data.attributes.map((attribute: Record<string, unknown>) =>
            typeof attribute?.formula === "string" && attribute.formula.includes('"rel:')
              ? { ...attribute, formula: remapRuleIds(attribute.formula, { relationship: remapRelationship }) }
              : attribute,
          ),
        }
      : data;

  return db.transaction(async (tx) => {
    const created = new Map<number, Project>();
    // Chosen in the transaction, so that a failure leaves nothing behind, renamed or not.
    const taken = options.markTakenNames
      ? new Set(
          (await tx.select({ name: projects.name }).from(projects).where(eq(projects.userId, options.userId))).map(
            (row) => row.name,
          ),
        )
      : null;
    const tried = new Map<string, number>();
    for (const entry of bundle) {
      const isMain = entry === file;
      const source = entry.project;
      const givenName = isMain ? options.main?.name : undefined;
      const name = givenName || (taken ? freeImportedName(source.name, taken, tried) : source.name);
      taken?.add(name);
      const [project] = await tx
        .insert(projects)
        .values({
          userId: options.userId,
          name,
          description: source.description ?? "",
          projectType: source.projectType,
          templateId: options.templateId ?? null,
          metamodelSetup:
            source.projectType !== "metamodel"
              ? null
              : source.metamodelSetup
                ? normalizeMetamodelSetup(source.metamodelSetup)
                : null,
          symbols: readProjectSymbols(source.symbols),
          sheets: readProjectSheets(source.sheets),
          valueLists: readValueLists(source.valueLists),
          // A balance space names its elements by id, and the elements get new ids here.
          balanceSpaces: readBalanceSpaces(source.balanceSpaces).map((space) => ({
            ...space,
            members: space.members.map((id) => elementIds.get(id) ?? id),
            ...(space.curves ? { curves: space.curves.map((curve) => ({ ...curve, element: elementIds.get(curve.element) ?? curve.element })) } : {}),
          })),
        })
        .returning();
      created.set(source.id, project);
    }
    const projectOf = (fileId: number) => created.get(fileId) ?? reused.get(fileId)?.project;
    const newProjectId = (fileId: number) => projectOf(fileId)?.id ?? fileId;

    for (const { project } of bundle) {
      const refs = project.referencedMetamodels ?? [];
      if (refs.length === 0) continue;
      const [updated] = await tx
        .update(projects)
        .set({ referencedMetamodels: refs.map(newProjectId) })
        .where(eq(projects.id, newProjectId(project.id)))
        .returning();
      created.set(project.id, updated);
    }

    /**
     * Rewires a type reference: `mm:<project>:<element>`, a plain element id,
     * or `node:<element>`, which a rule in a metamodel uses for one of its types.
     */
    const remapType = (value: unknown): unknown => {
      if (typeof value !== "string") return value;
      if (value.startsWith("node:")) return `node:${remapType(value.slice("node:".length))}`;
      const match = /^mm:(\d+):(.+)$/.exec(value);
      if (match && projectOf(Number(match[1]))) {
        return `mm:${newProjectId(Number(match[1]))}:${elementIds.get(match[2]) ?? match[2]}`;
      }
      return elementIds.get(value) ?? value;
    };
    // A file may give a target's type by its bare id: as `node:<id>` a model finds it in its metamodel too.
    const remapTarget = (value: unknown): unknown =>
      typeof value === "string" && elementIds.has(value) ? remapType(`node:${value}`) : remapType(value);
    /**
     * Rule targets (`targetType`, also inside conditions) are type
     * references too, and so are the types a rule's text names; its
     * relationships are relationships of the file.
     */
    const remapRule = (rule: ModelRule): ModelRule => {
      const walk = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(walk);
        if (!value || typeof value !== "object") return value;
        return Object.fromEntries(
          Object.entries(value).map(([key, inner]) => [key, key === "targetType" ? remapTarget(inner) : walk(inner)]),
        );
      };
      const remapped = walk(rule) as ModelRule;
      if (typeof rule.expression !== "string") return remapped;
      return {
        ...remapped,
        expression: remapRuleIds(rule.expression, {
          type: (target) => String(remapType(target)),
          relationship: remapRelationship,
        }),
      };
    };

    /** The type (or, on a relationship, the metamodel relationship) an attribute was copied from is one of the file too. */
    const remapInheritedFrom = (data: Record<string, unknown>, remap: (id: string) => unknown): Record<string, unknown> =>
      Array.isArray(data.attributes)
        ? {
            ...data,
            attributes: data.attributes.map((attribute: Record<string, unknown>) => {
              const from = attribute?.inheritedFrom as { nodeId?: unknown } | undefined;
              return from && typeof from.nodeId === "string"
                ? { ...attribute, inheritedFrom: { ...from, nodeId: remap(from.nodeId) } }
                : attribute;
            }),
          }
        : data;

    // Diagrams and patterns first: an element made from a pattern names it
    // by its new id. Created in file order, each project's views first.
    const viewIds = new Map<number, number>(Array.from(reused.values()).flatMap(({ patterns }) => Array.from(patterns)));
    const firstViewIds = new Map<number, number | null>();
    const diagrams: Array<{ view: FileView; id: number }> = [];
    for (const entry of bundle) {
      const projectId = newProjectId(entry.project.id);
      let first: number | null = null;
      const own = [
        ...entry.views.map((view) => ({ view, viewType: "view" as const })),
        ...(entry.patterns ?? []).map((view) => ({ view, viewType: "pattern" as const })),
      ];
      for (const { view, viewType } of own) {
        const [createdView] = await tx
          .insert(views)
          .values({
            projectId,
            name: view.name,
            description: view.description ?? null,
            viewType,
            modelRules: (view.modelRules ?? []).map(remapRule),
          })
          .returning();
        if (view.id !== undefined) viewIds.set(view.id, createdView.id);
        if (viewType === "view") first ??= createdView.id;
        diagrams.push({ view, id: createdView.id });
      }
      firstViewIds.set(entry.project.id, first);
    }

    // Copies made from a pattern in the file, or of a metamodel the project
    // keeps using, keep pointing at it; origins pointing elsewhere are
    // dropped (the copies stay). A copy placed
    // in several diagrams takes the origin of its last placement that has one.
    // What an origin names by id follows the new ids, or a pattern update
    // takes every pattern element for new and a bound slot for missing:
    // `members` (the pattern's elements and relationships when inserted) and
    // `bound` (slot to the model element that took its place).
    const remapId = (id: string) => elementIds.get(id) ?? relationshipIds.get(id) ?? id;
    const remapOriginLinks = (origin: Record<string, unknown>) => ({
      ...(Array.isArray(origin.members)
        ? { members: origin.members.map((id) => (typeof id === "string" ? remapId(id) : id)) }
        : {}),
      ...(origin.bound && typeof origin.bound === "object" && !Array.isArray(origin.bound)
        ? {
            bound: Object.fromEntries(
              Object.entries(origin.bound as Record<string, unknown>).map(([slotId, nodeId]) => [
                remapId(slotId),
                typeof nodeId === "string" ? remapId(nodeId) : nodeId,
              ]),
            ),
          }
        : {}),
    });
    /** A metamodel type's companions name patterns of the file (K1 in docs/decisions/patterns.md). */
    const remapCompanions = (data: Record<string, unknown>): Record<string, unknown> =>
      Array.isArray(data.companions)
        ? {
            ...data,
            companions: data.companions.map((companion: Record<string, unknown>) =>
              typeof companion?.patternId === "number" && viewIds.has(companion.patternId)
                ? { ...companion, patternId: viewIds.get(companion.patternId) }
                : companion,
            ),
          }
        : data;
    /** The origin with the new ids, or undefined when its pattern is neither in the file nor of an existing metamodel. */
    const rewiredOrigin = (origin: unknown): Record<string, unknown> | undefined => {
      if (!origin || typeof origin !== "object") return undefined;
      const { patternId: filePatternId, projectId: fileProjectId, elementId } = origin as Record<string, unknown>;
      const kept = existing.has(Number(fileProjectId));
      const patternId = kept ? filePatternId : viewIds.get(Number(filePatternId));
      const projectId = kept ? fileProjectId : projectOf(Number(fileProjectId))?.id;
      if (patternId === undefined || projectId === undefined) return undefined;
      return {
        ...origin,
        patternId,
        projectId,
        elementId: typeof elementId === "string" ? remapId(elementId) : elementId,
        ...remapOriginLinks(origin as Record<string, unknown>),
      };
    };
    const origins = new Map<string, Record<string, unknown>>();
    for (const { view } of diagrams) {
      const placed = new Set<string>();
      for (const node of view.nodes) {
        if (placed.has(node.id)) continue;
        placed.add(node.id);
        const origin = rewiredOrigin(node.data?.pattern);
        if (origin) origins.set(node.id, origin);
      }
    }

    // Elements, once each, in the project that owns them.
    const elementRows: Array<typeof nodes.$inferInsert> = [];
    for (const [fileId, newId] of Array.from(elementIds)) {
      const owner = elementOwner.get(fileId)!;
      if (existing.has(owner) || reused.has(owner)) continue;
      const record = elementRecord.get(fileId)!;
      const { typeId, pattern: _origin, ...data } = record.data;
      const origin = origins.get(fileId);
      elementRows.push({
        id: newId,
        projectId: newProjectId(owner),
        type: record.type,
        data: {
          ...remapCompanions(remapFormulas(remapInheritedFrom(data, remapType))),
          ...(typeId !== undefined ? { typeId: remapType(typeId) } : {}),
          ...(origin ? { pattern: origin } : {}),
        },
      });
    }
    // In chunks, not one statement per element: large files took seconds.
    for (const chunk of chunks(elementRows)) await tx.insert(nodes).values(chunk);

    // Where each diagram shows its elements, and its relationships.
    for (const { view, id: viewId } of diagrams) {
      const inDiagram = new Set(view.nodes.map((node) => node.id));
      const placed = new Set<string>();
      const placements: Array<typeof nodeViews.$inferInsert> = [];
      for (const node of view.nodes) {
        if (placed.has(node.id)) continue;
        placed.add(node.id);
        if (node.parentId && !inDiagram.has(node.parentId)) {
          throw new ProjectFileError(`Element ${node.id} is nested in an element outside its diagram`);
        }
        placements.push({
          nodeId: elementIds.get(node.id)!,
          viewId,
          position: node.position,
          parentId: node.parentId ? elementIds.get(node.parentId)! : null,
        });
      }
      for (const chunk of chunks(placements)) await tx.insert(nodeViews).values(chunk);
      if (view.edges.length > 0) {
        const relationshipRows = view.edges.map((edge) => {
            if (!inDiagram.has(edge.source) || !inDiagram.has(edge.target)) {
              throw new ProjectFileError(
                `Relationship ${edge.id ?? ""} in "${view.name}" connects elements outside the diagram`.replace("  ", " "),
              );
            }
            const { pattern: fileOrigin, ...fileData } = (edge.data ?? {}) as Record<string, unknown>;
            const stored = remapInheritedFrom(fileData, remapRelationship);
            // A relationship copied from a pattern of the file keeps pointing at it, as elements do.
            const origin = rewiredOrigin(fileOrigin);
            const withOrigin = origin ? { ...stored, pattern: origin } : stored;
            const related =
              typeof withOrigin.relationId === "string"
                ? { ...withOrigin, relationId: remapRelationId(withOrigin.relationId) }
                : withOrigin;
            // Linked copies of a relationship name it by id, and it gets a new id here (#130).
            const linked =
              typeof related.copyOf === "string" ? { ...related, copyOf: remapRelationship(related.copyOf) } : related;
            // A Same as names the relationships it pairs by id, and they get new ids here.
            const data = Array.isArray(linked.relationCorrespondences)
              ? {
                  ...linked,
                  relationCorrespondences: readRelationCorrespondences(linked).map((item) => ({
                    ...item,
                    sourceRelationId: remapRelationship(item.sourceRelationId),
                    targetRelationId: remapRelationship(item.targetRelationId),
                  })),
                }
              : linked;
            return {
              ...normalizeRelationship({ ...edge, edgeType: edge.edgeType ?? undefined, data }),
              id: (edge.id && relationshipIds.get(edge.id)) || `edge_${randomUUID()}`,
              viewId,
              source: elementIds.get(edge.source)!,
              target: elementIds.get(edge.target)!,
            };
          });
        for (const chunk of chunks(relationshipRows)) await tx.insert(edges).values(chunk);
      }
    }

    return {
      project: created.get(file.project.id)!,
      firstViewId: firstViewIds.get(file.project.id) ?? null,
      usedMetamodels: Array.from(reused.values(), ({ project }) => project),
      projects: created,
      firstViewIds,
    };
  });
}
