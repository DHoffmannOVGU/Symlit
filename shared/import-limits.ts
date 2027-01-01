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

/**
 * How many values (texts, numbers, lists, objects) an import may hold.
 * Read, each takes more memory than its letters in the file.
 */
export const IMPORT_VALUE_LIMIT = 8_000_000;
/** How much looking up of types and attributes one import may take: a second or two. */
const IMPORT_WORK_LIMIT = 10_000_000;

/** Whether JSON holds more values than an import may; counted before it is read. */
export function hasTooManyValues(json: Uint8Array): boolean {
  let count = 0;
  for (let index = 0; index < json.length; index += 1) {
    const byte = json[index];
    // Each value but the first follows one of , [ {
    if (byte === 0x2c || byte === 0x5b || byte === 0x7b) count += 1;
  }
  return count > IMPORT_VALUE_LIMIT;
}

/**
 * Counts the steps of an import whose number is a product (elements times the
 * attributes of their type), so that every import ends within a few seconds. `spend` throws what `error` makes when they are used up.
 */
export class ImportWork {
  private left = IMPORT_WORK_LIMIT;

  constructor(private readonly error: (message: string) => Error) {}

  /** Counts a text put together from parts of the file: a long part can be in very many of them. */
  text(value: string): string {
    this.spend(value.length / 10);
    return value;
  }

  spend(steps: number) {
    this.left -= steps;
    if (this.left < 0) throw this.error("The file is too large to import: it has too many elements with too many attributes. Import it in several parts.");
  }
}

export const megabytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value) ?? "").length / (1024 * 1024);
const shown = (megabytes: number) => `${Math.ceil(megabytes)} MB`;

type ImportedProject = { project: { name: string }; views: unknown; patterns?: unknown };

/** Why a project is too large to import; null when it is not. */
export function projectSizeProblem({ project, views, patterns }: ImportedProject): string | null {
  return sizeProblem(project.name, megabytesOf([views, patterns]));
}

export function sizeProblem(name: string, size: number): string | null {
  return size > PROJECT_LIMIT_MB
    ? `"${name}" has ${shown(size)}; one project can have up to ${PROJECT_LIMIT_MB} MB in an import. Export its diagrams in several files.`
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
