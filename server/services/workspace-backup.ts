import type { Project } from "@shared/schema";
import type { WorkspaceBackup } from "@shared/project-file";
import { storage } from "../storage";
import { buildProjectExport } from "./project-export";

type BackupEntry = WorkspaceBackup["projects"][number];

/**
 * Every project of a user's workspace as one file (#84), with the metamodels
 * they build on that belong to others but can be read. Each project is
 * written as a project file writes it (details, diagrams, patterns) and
 * appears once; references to projects that are gone are left out, so the
 * file can always be imported again.
 */
export async function buildWorkspaceBackup(
  userId: number,
  canRead: (project: Project) => Promise<boolean>,
): Promise<{ filename: string; body: string; projects: number }> {
  const own = await storage.getProjectsByUser(userId);
  const included = new Map<number, Project>(own.map((project) => [project.id, project]));
  const queue = own.flatMap((project) => (project.referencedMetamodels as number[] | null) ?? []);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (included.has(id)) continue;
    const project = await storage.getProject(id);
    if (!project || project.projectType !== "metamodel" || !(await canRead(project))) continue;
    included.set(id, project);
    queue.push(...((project.referencedMetamodels as number[] | null) ?? []));
  }

  const entries: BackupEntry[] = [];
  for (const project of Array.from(included.values())) {
    const file = await buildProjectExport(
      project.id,
      {
        format: "json",
        includeProjectDetails: true,
        includeElements: true,
        includeRelationships: true,
        includePatterns: true,
        includeReferencedMetamodels: false,
        includeLinkedProjects: false,
      },
      canRead,
      // Every linked project is in the backup itself.
      { keepLinks: true },
    );
    const parsed = JSON.parse(file.body) as BackupEntry & { export?: unknown };
    const references = ((parsed.project.referencedMetamodels ?? []) as number[]).filter((id) => included.has(id));
    entries.push({
      project: { ...parsed.project, referencedMetamodels: references },
      views: parsed.views,
      ...(parsed.patterns ? { patterns: parsed.patterns } : {}),
    });
  }
  const backup = {
    export: { version: 1 as const, kind: "workspace" as const, generatedAt: new Date().toISOString() },
    projects: entries,
  };
  const day = new Date().toISOString().slice(0, 10);
  return { filename: `symlit-workspace-${day}.json`, body: JSON.stringify(backup, null, 2), projects: entries.length };
}
