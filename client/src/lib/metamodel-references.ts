/** A project as far as its metamodel references go. */
type Referencing = { id: number; referencedMetamodels?: unknown };

const referencesOf = (project: Referencing | undefined) =>
  Array.isArray(project?.referencedMetamodels) ? (project!.referencedMetamodels as number[]) : [];

/**
 * The projects that build on a metamodel, directly or through other
 * metamodels: a metamodel cannot build on any of them, or the references
 * would go round in a circle (#100).
 */
export function projectsBuildingOn(projects: Referencing[], metamodelId: number): Set<number> {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const building = new Set<number>();
  const reaches = (id: number, seen: Set<number>): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    return referencesOf(byId.get(id)).some((next) => next === metamodelId || reaches(next, seen));
  };
  for (const project of projects) {
    if (project.id !== metamodelId && reaches(project.id, new Set())) building.add(project.id);
  }
  return building;
}
