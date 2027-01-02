import { projectFileSchema, type LibraryMetamodelSummary, type ProjectFile } from "@shared/project-file";
import { isCalculatedAttribute } from "@shared/related-formula";
import { readProjectSheets } from "@shared/sheets";
import faultTree from "../templates/library/fault-tree.json";
import hazardAnalysis from "../templates/library/hazard-analysis.json";
import ppr from "../templates/library/ppr.json";
import processFmea from "../templates/library/process-fmea.json";
import requirements from "../templates/library/requirements.json";
import { NotFoundError } from "../errors";
import { importProjectFile } from "./project-import";

/*
 * The metamodel library: verified metamodels shipped with Symlit, offered to
 * every user (also in the hosted edition, where each workspace gets its own
 * copy). An entry is a project file in server/templates/library/, written by
 * script/library/build.ts: its one referenced metamodel is the library
 * metamodel, its main project an example model built with it. Every entry is
 * checked by server/metamodel-library.test.ts: it imports, its example
 * validates as expected and its calculations give the expected values.
 *
 * Copying is clone and own: the copy is an ordinary metamodel of the user's,
 * it records the entry's id as its template, and later versions of the
 * library never change it.
 */

type LibraryFile = ProjectFile & { template: NonNullable<ProjectFile["template"]> & { library: { version: number } } };

const ENTRIES: LibraryFile[] = [ppr, requirements, processFmea, faultTree, hazardAnalysis].map((raw) => {
  const file = projectFileSchema.parse(raw);
  if (!file.template?.library) throw new Error(`Library entry ${file.project.name} has no library info`);
  if (file.referencedMetamodels?.length !== 1 || file.referencedMetamodels[0].project.projectType !== "metamodel") {
    throw new Error(`Library entry ${file.template.id} must bring exactly one metamodel`);
  }
  return file as LibraryFile;
});

const metamodelOf = (file: LibraryFile) => file.referencedMetamodels![0];

export function getLibraryFile(id: string): LibraryFile | undefined {
  return ENTRIES.find((file) => file.template.id === id);
}

interface FileNodeData {
  label?: string;
  type?: string;
  color?: string;
  attributes?: Array<{ name?: string; type?: string }>;
}

export function listLibraryMetamodels(): LibraryMetamodelSummary[] {
  return ENTRIES.map((file) => {
    const metamodel = metamodelOf(file);
    const nodes = metamodel.views.flatMap((view) => view.nodes ?? []);
    const nameOf = new Map(nodes.map((node) => [node.id, String((node.data as FileNodeData)?.label ?? "")]));
    const edges = metamodel.views.flatMap((view) => view.edges ?? []);
    const exampleElements = new Set(file.views.flatMap((view) => (view.nodes ?? []).map((node) => node.id)));
    return {
      id: file.template.id,
      name: file.template.name,
      description: file.template.description,
      version: file.template.library.version,
      metamodelName: metamodel.project.name,
      metamodelDescription: metamodel.project.description ?? "",
      types: nodes.map((node) => {
        const data = (node.data ?? {}) as FileNodeData;
        return {
          name: data.label ?? "",
          kind: data.type ?? "",
          ...(data.color ? { color: data.color } : {}),
          calculated: (data.attributes ?? [])
            .filter((attribute) => isCalculatedAttribute({ type: attribute.type }))
            .map((attribute) => attribute.name ?? ""),
        };
      }),
      relationships: edges
        .filter((edge) => (edge.edgeType ?? "association") !== "generalization")
        .map((edge) => ({
          name: String((edge.data as { label?: string } | undefined)?.label ?? ""),
          source: nameOf.get(edge.source) ?? "",
          target: nameOf.get(edge.target) ?? "",
        })),
      rules: metamodel.views.flatMap((view) => (view.modelRules ?? []).map((rule) => rule.name)),
      sheets: readProjectSheets(metamodel.project.sheets).map((sheet) => sheet.name),
      example: { name: file.project.name, description: file.project.description ?? "", elements: exampleElements.size },
    };
  });
}

/**
 * Copies a library metamodel into the user's projects: the metamodel alone,
 * or with the example model built on the copy.
 */
export async function copyLibraryMetamodel(id: string, userId: number, input: { name?: string; withExample?: boolean }) {
  const file = getLibraryFile(id);
  if (!file) throw new NotFoundError("This metamodel is not in the library");
  const metamodel = metamodelOf(file);
  const named = { ...metamodel, project: { ...metamodel.project, name: input.name || metamodel.project.name } };
  if (input.withExample) {
    const result = await importProjectFile({ ...file, referencedMetamodels: [named] }, { userId, templateId: id });
    const copy = result.projects.get(metamodel.project.id)!;
    return { project: copy, example: result.project, firstViewId: result.firstViewId, firstViewProjectId: result.project.id };
  }
  const result = await importProjectFile(
    { template: file.template, export: { version: 1, kind: "metamodel" }, ...named },
    { userId, templateId: id },
  );
  return { project: result.project, example: null, firstViewId: result.firstViewId, firstViewProjectId: result.project.id };
}
