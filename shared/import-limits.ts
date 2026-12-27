/** What a request may send, except an import. */
export const REQUEST_LIMIT_MB = 10;
/** What an import may send: a workspace backup holds many projects. */
export const IMPORT_LIMIT_MB = 100;
/**
 * How large one project in an import may be. The embedded database (PGlite)
 * breaks on a query whose answer or values exceed 16 MB: it fails, and so does
 * every query after it until the server restarts. A project is read in steps
 * (server/services/read-steps.ts), but one change to it is one row of the
 * timeline. jsonb is about a tenth longer as text than JSON is.
 */
export const PROJECT_LIMIT_MB = 12;

const megabytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value) ?? "").length / (1024 * 1024);
const shown = (megabytes: number) => `${Math.ceil(megabytes)} MB`;

type ImportedProject = { project: { name: string }; views: unknown; patterns?: unknown };

/** Why a project is too large to import; null when it is not. */
export function projectSizeProblem({ project, views, patterns }: ImportedProject): string | null {
  const size = megabytesOf([views, patterns]);
  return size > PROJECT_LIMIT_MB
    ? `"${project.name}" has ${shown(size)}; one project can have up to ${PROJECT_LIMIT_MB} MB in an import. Export its diagrams in several files.`
    : null;
}

/** Why a workspace backup could not be imported again; null when it can. */
export function backupSizeProblem(backup: { projects: ImportedProject[] }): string | null {
  const size = megabytesOf(backup);
  if (size > IMPORT_LIMIT_MB) return `It has ${shown(size)}; an import can have up to ${IMPORT_LIMIT_MB} MB. Export the projects one by one as well.`;
  for (const project of backup.projects) {
    const problem = projectSizeProblem(project);
    if (problem) return problem;
  }
  return null;
}
