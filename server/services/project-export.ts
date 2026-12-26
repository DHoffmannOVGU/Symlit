import { relationshipKey } from "@shared/relationship-copies";
import { placedModelRules } from "@shared/model-rules";
import type { ModelRule, Project } from "@shared/schema";
import { unfoldAttributes, isPerEntry, type ValueList } from "@shared/value-lists";
import { metamodelKnowledge, valueListsOf } from "./relationship-links";
import type { ProjectExportOptions } from "@shared/routes";
import { readProjectSymbols } from "@shared/symbols";
import { linkedProjects, modelDataOf } from "./linked-projects";
import { displayEntryNames, withCalculatedValues, type GraphAttribute } from "@shared/related-formula";
import { storage } from "../storage";
import { metamodelNsURI, metamodelToEcore, modelToXmi, type EcoreSourceProject } from "@shared/ecore-export";
import { EcoreImportError, ecoreToProjectFile, xmiNamespaces, xmiToProjectFile } from "@shared/ecore-import";
import type { ProjectFileInput } from "@shared/project-file";

/** An export that cannot be made from this project, such as a model as XMI without a metamodel. */
export class ProjectExportError extends Error {
  readonly status = 400;
}

/**
 * The metamodels behind `ids`, each once, the ones named first: a metamodel
 * can build on another. Deleted or unreadable ones are left out.
 */
async function collectMetamodels(
  ids: number[],
  canRead: (project: Project) => Promise<boolean>,
  skip: number[] = [],
): Promise<EcoreSourceProject[]> {
  const visited = new Set<number>(skip);
  const collected: EcoreSourceProject[] = [];
  const queue = [...ids];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const project = await storage.getProject(id);
    if (!project || project.projectType !== "metamodel" || !(await canRead(project))) continue;
    collected.push(await storage.getProjectExportData(id));
    queue.push(...((project.referencedMetamodels ?? []) as number[]));
  }
  return collected;
}

/**
 * Quotes a CSV cell. Cells that a spreadsheet would evaluate as a formula
 * (starting with =, +, -, @, tab or carriage return) are prefixed with an
 * apostrophe so opening an export cannot run injected formulas.
 */
export function csvCell(value: unknown): string {
  let text =
    value === null || value === undefined
      ? ""
      : typeof value === "string"
        ? value
        : JSON.stringify(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

export interface ProjectExportFile {
  filename: string;
  contentType: string;
  body: string;
}

/**
 * Builds a project export as JSON or CSV. `canRead` decides whether a
 * referenced metamodel may be included; inaccessible ones are left out.
 */
type ViewWithAttributes = { nodes: Array<{ data?: unknown }>; edges: Array<{ data?: unknown }> };

/**
 * Views as a format without lists can say them: an attribute with a value for
 * each entry of a list (#473) is one attribute for each ("flow for H2"), as
 * in tables, and formulas name the entries.
 */
function withEntriesAsAttributes<View extends ViewWithAttributes>(views: View[], lists: ValueList[]): View[] {
  if (lists.length === 0) return views;
  const attributesOf = (data: unknown) => {
    const attributes = (data as { attributes?: unknown } | null | undefined)?.attributes;
    return Array.isArray(attributes) ? (attributes as Array<GraphAttribute & { inheritedFrom?: { attrId?: string } }>) : [];
  };
  // Formulas read such an attribute by its own id, which none of the ones written has.
  const names = new Map(views.flatMap((view) => [...view.nodes, ...view.edges]).flatMap(({ data }) => attributesOf(data).filter(isPerEntry).map(({ id, name }) => [id, name] as const)));
  const formulaText = (formula: string) =>
    displayEntryNames(formula, lists).replace(/\[attr:([^\]]+)\]/g, (reference, id: string) => (names.has(id) ? `[${names.get(id)}]` : reference));
  const written = <Holder extends { data?: unknown }>(holder: Holder): Holder => {
    const attributes = attributesOf(holder.data);
    if (attributes.length === 0) return holder;
    const next = unfoldAttributes(attributes, lists).map(({ of, ...attribute }) => ({
      ...attribute,
      ...(typeof attribute.formula === "string" ? { formula: formulaText(attribute.formula) } : {}),
      // The type's attribute it is a copy of is written for each entry too.
      ...(of && attribute.inheritedFrom?.attrId ? { inheritedFrom: { ...attribute.inheritedFrom, attrId: `${attribute.inheritedFrom.attrId}@${of.entry.id}` } } : {}),
    }));
    return { ...holder, data: { ...(holder.data as object), attributes: next } };
  };
  return views.map((view) => ({ ...view, nodes: view.nodes.map(written), edges: view.edges.map(written) }));
}

/** A file can be passed on: it must not carry the project's public link. */
function withoutShareToken(project: Project): Omit<Project, "shareToken"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { shareToken, ...rest } = project;
  return rest;
}

/**
 * A project without the ones it is linked to: the elements it shows of them
 * are its own, with the symbols they show, so that the file is a whole model.
 * The rules written in the others apply here too (#530): the first diagram has
 * them. `modelViews` are the diagrams of all linked projects.
 */
function byItself<View extends { id: number; projectId: number; modelRules?: ModelRule[] | null; nodes: Array<{ projectId: number; data?: unknown }> }>(
  project: Project,
  modelViews: View[],
  linked: Project[],
) {
  const views = modelViews.filter((view) => view.projectId === project.id);
  const ownViewIds = new Set(views.map((view) => view.id));
  const fromOthers = placedModelRules(modelViews).filter(({ places }) => places.every(({ viewId }) => !ownViewIds.has(viewId))).map(({ rule }) => rule);
  const linkedIds = new Set(linked.map((entry) => entry.id));
  const shown = JSON.stringify(views.flatMap((view) => view.nodes.filter((node) => linkedIds.has(node.projectId)).map((node) => node.data)));
  const symbols = readProjectSymbols(project.symbols);
  for (const symbol of linked.flatMap((entry) => readProjectSymbols(entry.symbols))) {
    if (shown.includes(symbol.id) && !symbols.some((known) => known.id === symbol.id)) symbols.push(symbol);
  }
  return {
    project: { ...project, symbols, linkGroup: null },
    views: views.map((view, index) => ({
      ...view,
      ...(index === 0 && fromOthers.length > 0 ? { modelRules: [...(view.modelRules ?? []), ...fromOthers] } : {}),
      nodes: view.nodes.map((node) => (linkedIds.has(node.projectId) ? { ...node, projectId: project.id } : node)),
    })),
  };
}

export async function buildProjectExport(
  projectId: number,
  options: ProjectExportOptions,
  canRead: (project: Project) => Promise<boolean>,
  /** `keepLinks`: elements of linked projects stay theirs, though those are not in this file (they are beside it in a backup). */
  { keepLinks = false }: { keepLinks?: boolean } = {},
): Promise<ProjectExportFile> {
  const { project: storedProject, ownViews, views: modelViews, spaces } = await modelDataOf(projectId);
  const stored = { project: storedProject, views: ownViews };
  const fileSafeName = stored.project.name.replace(/[^a-z0-9-_]+/gi, "_");

  const lists = await valueListsOf(stored.project);
  if (options.format === "ecore" || options.format === "xmi") {
    const listed = <Source extends EcoreSourceProject>(source: Source): Source => ({ ...source, views: withEntriesAsAttributes(source.views, lists) });
    const referenced = (stored.project.referencedMetamodels as number[] | null) ?? [];
    if (stored.project.projectType === "metamodel") {
      if (options.format === "xmi") throw new ProjectExportError("A metamodel is exported as Ecore; XMI is for models.");
      const body = metamodelToEcore(listed(stored), (await collectMetamodels(referenced, canRead, [projectId])).map(listed));
      return { filename: `${fileSafeName}.ecore`, contentType: "application/xml; charset=utf-8", body };
    }
    const metamodels = (await collectMetamodels(referenced, canRead, [projectId])).map(listed);
    if (metamodels.length === 0) throw new ProjectExportError("This model uses no metamodel, so there is no Ecore model for it.");
    if (options.format === "ecore") {
      const [first, ...rest] = metamodels;
      const body = metamodelToEcore(first, rest);
      return { filename: `${first.project.name.replace(/[^a-z0-9-_]+/gi, "_")}.ecore`, contentType: "application/xml; charset=utf-8", body };
    }
    const body = modelToXmi(listed(stored), metamodels);
    return { filename: `${fileSafeName}.xmi`, contentType: "application/xml; charset=utf-8", body };
  }
  // A model's calculated values are worked out over the whole project and those linked to it, as
  // the editor shows them, with its relationships linked to the metamodel relationships they stand for.
  // A metamodel's types only define the formulas.
  const calculatedViews =
    stored.project.projectType === "instance"
      ? withCalculatedValues(
          modelViews,
          await metamodelKnowledge((stored.project.referencedMetamodels as number[] | null) ?? []),
          spaces,
        )
      : modelViews;
  const linked = options.format === "json" ? await linkedProjects(stored.project) : [];
  const linksStay = linked.length > 0 && (keepLinks || options.includeLinkedProjects);
  const viewsOf = (id: number) => calculatedViews.filter((view) => view.projectId === id);
  const exportData =
    linked.length === 0 || linksStay
      ? { project: stored.project, views: viewsOf(projectId) }
      : byItself(stored.project, calculatedViews, linked);
  const safeName = exportData.project.name.replace(/[^a-z0-9-_]+/gi, "_");
  const selectedViewIds = options.viewIds
    ? new Set(options.viewIds)
    : null;
  const selectedViews = exportData.views.filter(
    (view) => !selectedViewIds || selectedViewIds.has(view.id),
  );
  // JSON carries the lists; a table of rows has an attribute for each entry.
  const listedViews = options.format === "json" ? selectedViews : withEntriesAsAttributes(selectedViews, lists);
  const modelKind =
    exportData.project.projectType === "metamodel"
      ? "metamodel"
      : exportData.project.projectType === "instance"
        ? "instance-model"
        : "method-model";

  if (options.format === "elements-csv") {
    const rows = listedViews.flatMap((view) =>
      view.nodes.map((node) => {
        const data = (node.data ?? {}) as Record<string, unknown>;
        return [
          view.id,
          view.name,
          node.id,
          data.label,
          node.type,
          data.type,
          data.typeId,
          data.description,
          node.position?.x,
          node.position?.y,
          data.attributes,
        ];
      }),
    );
    const payload = toCsv(
      [
        "view_id",
        "view_name",
        "element_id",
        "name",
        "node_kind",
        "type",
        "type_id",
        "description",
        "position_x",
        "position_y",
        "attributes",
      ],
      rows,
    );
    const filename = `${modelKind}-${safeName}-elements-${Date.now()}.csv`;
    return { filename, contentType: "text/csv; charset=utf-8", body: payload };
  }

  if (options.format === "relationships-csv") {
    // A relationship shown in several diagrams is one row: its first copy (#130).
    const listed = new Set<string>();
    const rows = listedViews.flatMap((view) =>
      view.edges.filter((edge) => !listed.has(relationshipKey(edge)) && listed.add(relationshipKey(edge))).map((edge) => {
        const data = (edge.data ?? {}) as Record<string, unknown>;
        return [
          view.id,
          view.name,
          relationshipKey(edge),
          edge.source,
          edge.target,
          data.label,
          data.edgeType ?? edge.edgeType,
          data.description,
          data.multiplicity,
          data.variability,
          // Its attribute values (a share, a quantity), as JSON like the elements CSV (#169).
          Array.isArray(data.attributes) && data.attributes.length > 0 ? data.attributes : "",
        ];
      }),
    );
    const payload = toCsv(
      [
        "view_id",
        "view_name",
        "relationship_id",
        "source_id",
        "target_id",
        "label",
        "relationship_type",
        "description",
        "multiplicity",
        "variability",
        "attributes",
      ],
      rows,
    );
    const filename = `${modelKind}-${safeName}-relationships-${Date.now()}.csv`;
    return { filename, contentType: "text/csv; charset=utf-8", body: payload };
  }

  const serializeViews = (viewRows: typeof selectedViews) =>
    viewRows.map((view) => {
      const { nodes, edges, ...viewDetails } = view;
      return {
        ...viewDetails,
        ...(options.includeElements ? { nodes } : {}),
        ...(options.includeRelationships ? { edges } : {}),
      };
    });
  const patternsOf = async (id: number) =>
    options.includePatterns
      ? serializeViews(
          await Promise.all(
            (await storage.getPatterns(id)).map(async (pattern) => ({
              ...pattern,
              ...(await storage.getFlow(pattern.id)),
            })),
          ),
        )
      : undefined;
  const patterns = await patternsOf(projectId);
  // Referenced metamodels are collected recursively (a metamodel can build on
  // another one), each once, skipping deleted or unreadable projects.
  const collectReferencedMetamodels = async () => {
    const visited = new Set<number>([projectId]);
    const collected: Array<{
      project: Omit<Project, "shareToken">;
      views: ReturnType<typeof serializeViews>;
      patterns?: ReturnType<typeof serializeViews>;
    }> = [];
    const queue = [...((exportData.project.referencedMetamodels ?? []) as number[])];
    while (queue.length > 0) {
      const metamodelId = queue.shift()!;
      if (visited.has(metamodelId)) continue;
      visited.add(metamodelId);
      const target = await storage.getProject(metamodelId);
      if (!target || target.projectType !== "metamodel" || !(await canRead(target))) continue;
      const metamodel = await storage.getProjectExportData(metamodelId);
      const metamodelPatterns = await patternsOf(metamodelId);
      collected.push({
        project: withoutShareToken(metamodel.project),
        views: serializeViews(metamodel.views),
        ...(metamodelPatterns ? { patterns: metamodelPatterns } : {}),
      });
      queue.push(...((target.referencedMetamodels ?? []) as number[]));
    }
    return collected;
  };
  const referencedMetamodels =
    options.includeReferencedMetamodels && exportData.project.projectType === "instance"
      ? await collectReferencedMetamodels()
      : undefined;
  const linkedEntries =
    linksStay && options.includeLinkedProjects
      ? await Promise.all(
          linked.map(async (entry) => {
            const entryPatterns = await patternsOf(entry.id);
            return { project: withoutShareToken(entry), views: serializeViews(viewsOf(entry.id)), ...(entryPatterns ? { patterns: entryPatterns } : {}) };
          }),
        )
      : undefined;
  const payload = JSON.stringify(
    {
      export: {
        version: 1,
        generatedAt: new Date().toISOString(),
        kind: modelKind,
      },
      project: options.includeProjectDetails
        ? withoutShareToken(exportData.project)
        : {
            id: exportData.project.id,
            name: exportData.project.name,
            projectType: exportData.project.projectType,
            // Elements refer to symbols by id, so they go wherever the elements go.
            ...(exportData.project.symbols.length > 0 ? { symbols: exportData.project.symbols } : {}),
            // Sheets are part of what the project defines, like its rules.
            ...(exportData.project.sheets.length > 0 ? { sheets: exportData.project.sheets } : {}),
            // Attributes name the lists they have values for by id.
            ...(exportData.project.valueLists.length > 0 ? { valueLists: exportData.project.valueLists } : {}),
            // Balance spaces name elements, so they go only where the elements go.
            ...(options.includeElements && exportData.project.balanceSpaces.length > 0
              ? { balanceSpaces: exportData.project.balanceSpaces }
              : {}),
            ...(linkedEntries ? { linkGroup: exportData.project.linkGroup } : {}),
          },
      views: serializeViews(selectedViews),
      ...(patterns ? { patterns } : {}),
      ...(referencedMetamodels
        ? { referencedMetamodels }
        : {}),
      ...(linkedEntries ? { linkedProjects: linkedEntries } : {}),
    },
    null,
    2,
  );
  const filename = `${modelKind}-${safeName}-${Date.now()}.json`;
  return { filename, contentType: "application/json; charset=utf-8", body: payload };
}

/**
 * What an Ecore/XMI import creates. A model as XMI uses a metamodel the
 * workspace has when its namespace names it and it defines every class the
 * model uses (a model exported from here, imported again); otherwise the
 * metamodels come from the Ecore file, as new projects.
 */
export async function readEcoreImport(
  input: { ecore?: string; xmi?: string; name?: string },
  userId: number,
  canRead: (project: Project) => Promise<boolean>,
): Promise<{ file: ProjectFileInput; notes: string[]; existingMetamodels?: number[] }> {
  if (!input.xmi) return ecoreToProjectFile(input.ecore!);
  const namespaces = new Set(xmiNamespaces(input.xmi));
  const candidates = (await storage.getProjectsByUser(userId)).filter(
    (project) => project.projectType === "metamodel" && namespaces.has(metamodelNsURI(project.name)),
  );
  for (const candidate of candidates) {
    if (!(await canRead(candidate))) continue;
    const metamodels = await collectMetamodels([candidate.id], canRead);
    const [first, ...rest] = metamodels;
    if (!first) continue;
    const imported = xmiToProjectFile(input.xmi, metamodelToEcore(first, rest), input.name, { metamodelsExist: true });
    if (imported.untyped === 0) {
      return { file: imported.file, notes: imported.notes, existingMetamodels: metamodels.map((entry) => entry.project.id) };
    }
  }
  if (!input.ecore) {
    throw new EcoreImportError("No metamodel here fits this model. Choose its Ecore file together with the XMI file.");
  }
  return xmiToProjectFile(input.xmi, input.ecore, input.name);
}
