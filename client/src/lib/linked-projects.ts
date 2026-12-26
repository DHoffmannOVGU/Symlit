type Linkable = { id: number; linkGroup?: string | null };

/** The projects linked to one, without itself: parts of one model (docs/decisions/linked-projects.md). */
export const linkedProjectsOf = <T extends Linkable>(project: Linkable | null | undefined, projects: T[] | undefined): T[] =>
  project?.linkGroup ? (projects ?? []).filter((other) => other.id !== project.id && other.linkGroup === project.linkGroup) : [];
