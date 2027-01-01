import { relationshipKey } from "@shared/relationship-copies";
import type { Project } from "@shared/schema";
import { unfoldAttributes, isPerEntry, type ValueList } from "@shared/value-lists";
import { metamodelKnowledge, valueListsOf } from "./relationship-links";
import type { ProjectExportOptions } from "@shared/routes";
import { readBalanceSpaces } from "@shared/balance-spaces";
import { displayEntryNames, withCalculatedValues, type GraphAttribute } from "@shared/related-formula";
import { storage } from "../storage";
import { namespacesOf, metamodelToEcore, modelToXmi, SYMLIT_SOURCE, type EcoreSourceProject } from "@shared/ecore-export";
import { ImportWork } from "@shared/import-limits";
import { EcoreImportError, ecoreToProjectFile, xmiNamespaces, xmiToProjectFile, type ImportedFile } from "@shared/ecore-import";
import type { ProjectFileInput } from "@shared/project-file";
import { applyEdgeLayout } from "@shared/edge-route";
import { interfaceTypeIds } from "@shared/interfaces";
import { movedTo } from "@shared/placement";
import { normalizeHandleId } from "@shared/relationships";
import { LayoutTooLongError } from "./elk-worker";
import { layoutDiagram } from "./view-layout";
import { attributeColumns, elementsXlsx } from "./element-table";

/** An export that cannot be made from this project, such as a model as XMI without a metamodel. */
export class ProjectExportError extends Error {
  readonly status = 400;
}

/** A project's patterns, as its diagrams are exported. */
const patternsWithContent = async (id: number) => {
  const patterns = await storage.getPatterns(id);
  const flows = await storage.getFlows(patterns.map((pattern) => pattern.id));
  return patterns.map(({ id: patternId, name, description, modelRules }) => ({ id: patternId, name, description, modelRules, ...flows.get(patternId)! }));
};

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
    collected.push({ ...(await storage.getProjectExportData(id)), patterns: await patternsWithContent(id) });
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
  /** What is sent instead of `body` for a file that is not text (Excel). */
  bytes?: Buffer;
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
function withEntriesAsAttributes<View extends ViewWithAttributes>(views: View[], lists: ValueList[], keepEntries = false): View[] {
  if (lists.length === 0) return views;
  const attributesOf = (data: unknown) => {
    const attributes = (data as { attributes?: unknown } | null | undefined)?.attributes;
    return Array.isArray(attributes) ? (attributes as Array<GraphAttribute & { inheritedFrom?: { attrId?: string } }>) : [];
  };
  // Formulas read such an attribute by its own id, which none of the ones written has.
  const names = new Map(views.flatMap((view) => [...view.nodes, ...view.edges]).flatMap(({ data }) => attributesOf(data).filter(isPerEntry).map(({ id, name }) => [id, name] as const)));
  const formulaText = (formula: string) =>
    displayEntryNames(formula, lists).replace(/\[attr:([^\]]+)(?:\]|$)/g, (reference, id: string) => (reference.endsWith("]") && names.has(id) ? `[${names.get(id)}]` : reference));
  const written = <Holder extends { data?: unknown }>(holder: Holder): Holder => {
    const attributes = attributesOf(holder.data);
    if (attributes.length === 0) return holder;
    const next = unfoldAttributes(attributes, lists).map(({ of, ...attribute }) => ({
      ...attribute,
      // For an import, which makes one attribute of them again (shared/ecore-details.ts).
      ...(of && keepEntries ? { entryOf: { id: of.id, name: of.name, list: of.list.id, entry: of.entry.id, ...(attribute.formula ? { formula: attribute.formula } : {}) } } : {}),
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

export async function buildProjectExport(
  projectId: number,
  options: ProjectExportOptions,
  canRead: (project: Project) => Promise<boolean>,
): Promise<ProjectExportFile> {
  const stored = await storage.getProjectExportData(projectId);
  const fileSafeName = stored.project.name.replace(/[^a-z0-9-_]+/gi, "_");

  const lists = await valueListsOf(stored.project);
  if (options.format === "ecore" || options.format === "xmi") {
    const listed = <Source extends EcoreSourceProject>(source: Source): Source => ({ ...source, views: withEntriesAsAttributes(source.views, lists, true) });
    const referenced = (stored.project.referencedMetamodels as number[] | null) ?? [];
    if (stored.project.projectType === "metamodel") {
      if (options.format === "xmi") throw new ProjectExportError("A metamodel is exported as Ecore; XMI is for models.");
      const body = metamodelToEcore({ ...listed(stored), patterns: await patternsWithContent(projectId) }, (await collectMetamodels(referenced, canRead, [projectId])).map(listed));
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
  // A model's calculated values are worked out over the whole project, as the editor shows
  // them, with its relationships linked to the metamodel relationships they stand for.
  // A metamodel's types only define the formulas.
  const exportData =
    stored.project.projectType === "instance"
      ? {
          ...stored,
          views: withCalculatedValues(
            stored.views,
            await metamodelKnowledge((stored.project.referencedMetamodels as number[] | null) ?? [], stored.project.valueLists),
            readBalanceSpaces(stored.project.balanceSpaces),
          ),
        }
      : stored;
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

  if (options.format === "elements-xlsx") {
    if (exportData.project.projectType === "metamodel") throw new ProjectExportError("The Excel list is for the elements of a model. Export the types as CSV.");
    return {
      filename: `${modelKind}-${safeName}-elements-${Date.now()}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: "",
      bytes: elementsXlsx(listedViews, exportData.project.name),
    };
  }

  if (options.format === "elements-csv") {
    // What people read comes first, a column for each attribute (#606); what programs need follows.
    const readable = ["name", "type", "description", "view_name"];
    const technical = ["view_id", "element_id", "node_kind", "type_id", "position_x", "position_y", "attributes"];
    const columns = attributeColumns(listedViews.flatMap((view) => view.nodes), [...readable, ...technical]);
    const rows = listedViews.flatMap((view) =>
      view.nodes.map((node) => {
        const data = (node.data ?? {}) as Record<string, unknown>;
        return [
          data.label,
          data.type,
          data.description,
          view.name,
          ...columns.cells(data),
          view.id,
          node.id,
          node.type,
          data.typeId,
          node.position?.x,
          node.position?.y,
          data.attributes,
        ];
      }),
    );
    const payload = toCsv([...readable, ...columns.headings, ...technical], rows);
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
          },
      views: serializeViews(selectedViews),
      ...(patterns ? { patterns } : {}),
      ...(referencedMetamodels
        ? { referencedMetamodels }
        : {}),
    },
    null,
    2,
  );
  const filename = `${modelKind}-${safeName}-${Date.now()}.json`;
  return { filename, contentType: "application/json; charset=utf-8", body: payload };
}

/** Larger diagrams stay in rows: a layout of them would keep the import waiting. */
const MOST_ELEMENTS_LAID_OUT = 120;
/** What laying out the diagrams of one import may take together; the rest stays in rows. */
const LAYOUT_TIME_MS = 15_000;

/** Lays out the diagrams of projects whose file says nothing about them, as Auto layout does. */
async function withLayout({ file, notes, notDrawn }: ImportedFile): Promise<{ file: ProjectFileInput; notes: string[] }> {
  const end = Date.now() + LAYOUT_TIME_MS;
  const interfaceTypes = interfaceTypeIds(
    (file.referencedMetamodels ?? []).flatMap((metamodel) =>
      (metamodel.views ?? []).flatMap((view) => (view.nodes ?? []).map((node) => ({ id: `mm:${metamodel.project.id}:${node.id}`, type: node.type }))),
    ),
  );
  for (const entry of [file, ...(file.referencedMetamodels ?? [])]) {
    if (!notDrawn.includes(entry.project.id)) continue;
    for (const view of entry.views ?? []) {
      const [nodes, edges] = [view.nodes ?? [], view.edges ?? []];
      if (nodes.length > MOST_ELEMENTS_LAID_OUT || edges.length > 2 * MOST_ELEMENTS_LAID_OUT) continue;
      if (Date.now() > end) return { file, notes };
      let layout: Awaited<ReturnType<typeof layoutDiagram>>;
      try {
        layout = await layoutDiagram(nodes, edges.map((edge) => ({ ...edge, id: edge.id! })), { interfaceTypes });
      } catch (error) {
        if (error instanceof LayoutTooLongError) continue;
        throw error;
      }
      const positions = new Map(layout.nodes.map(({ id, position }) => [id, position]));
      const routed = new Map(layout.edges.map((edge) => [edge.id, edge]));
      view.nodes = nodes.map((node) => ({ ...node, position: movedTo(node.position, positions.get(node.id) ?? node.position) }));
      view.edges = edges.map((edge) => {
        const next = applyEdgeLayout(edge, routed.get(edge.id!));
        return { ...next, sourceHandle: normalizeHandleId("source", next.sourceHandle), targetHandle: normalizeHandleId("target", next.targetHandle) };
      });
    }
  }
  return { file, notes };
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
  if (!input.xmi) return withLayout(ecoreToProjectFile(input.ecore!));
  const namespaces = new Set(xmiNamespaces(input.xmi));
  const candidates = (await storage.getProjectsByUser(userId)).filter(
    (project) => {
      if (project.projectType !== "metamodel") return false;
      const { own, byName } = namespacesOf(project);
      // Another tool's Ecore file given with the model is read: it can be newer than the metamodel here.
      if (own && namespaces.has(own)) return !input.ecore || input.ecore.includes(SYMLIT_SOURCE.metamodel);
      return namespaces.has(byName);
    },
  );
  const work = new ImportWork((message) => new EcoreImportError(message));
  for (const candidate of candidates) {
    if (!(await canRead(candidate))) continue;
    const lists = await valueListsOf(candidate);
    const metamodels = (await collectMetamodels([candidate.id], canRead)).map((source) => ({ ...source, views: withEntriesAsAttributes(source.views, lists, true) }));
    const [first, ...rest] = metamodels;
    if (!first) continue;
    const imported = xmiToProjectFile(input.xmi, metamodelToEcore(first, rest), input.name, { metamodelsExist: true, work });
    if (imported.untyped === 0) {
      return { ...(await withLayout(imported)), existingMetamodels: metamodels.map((entry) => entry.project.id) };
    }
  }
  if (!input.ecore) {
    throw new EcoreImportError("No metamodel here fits this model. Choose its Ecore file together with the XMI file.");
  }
  return withLayout(xmiToProjectFile(input.xmi, input.ecore, input.name));
}
