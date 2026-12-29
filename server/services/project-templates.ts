import { projectFileSchema, type ProjectFile } from "@shared/project-file";
import tutorial from "../templates/tutorial.json";
import tutorialCalc from "../templates/tutorial-calc.json";
import tutorialClassify from "../templates/tutorial-classify.json";
import tutorialPpr from "../templates/tutorial-ppr.json";
import tutorialReuse from "../templates/tutorial-reuse.json";
import tutorialStructure from "../templates/tutorial-structure.json";
import { NotFoundError } from "../errors";
import { importProjectFile } from "./project-import";

/*
 * The tutorials' project templates: project files (the export format) shipped
 * in server/templates/. Starting a tutorial imports its file and records the
 * template's id on every created project. Ready-made metamodels to work with
 * are in the library instead (metamodel-library.ts). See
 * docs/decisions/project-templates.md.
 */

const BUILT_IN: unknown[] = [tutorial, tutorialPpr, tutorialCalc, tutorialClassify, tutorialStructure, tutorialReuse];

const templates: Array<ProjectFile & { template: NonNullable<ProjectFile["template"]> }> =
  BUILT_IN.map((raw) => {
    const file = projectFileSchema.parse(raw);
    if (!file.template) throw new Error(`Built-in template ${file.project.name} has no template info`);
    return { ...file, template: file.template };
  });

export async function createProjectFromTemplate(id: string, userId: number) {
  const file = templates.find((candidate) => candidate.template.id === id);
  if (!file) throw new NotFoundError("Project template not found");
  return importProjectFile(file, { userId, templateId: id });
}
