import type { Express } from "express";
import { z } from "zod";
import { api } from "@shared/routes";
import { projectRole } from "../auth";
import { buildProjectExport, ProjectExportError, readEcoreImport } from "../services/project-export";
import { importProjectFile, ProjectFileError } from "../services/project-import";
import { buildWorkspaceBackup } from "../services/workspace-backup";
import { graphFromFlows, withCalculatedValues } from "@shared/related-formula";
import { metamodelKnowledge } from "../services/relationship-links";
import { EcoreImportError } from "@shared/ecore-import";
import { storage } from "../storage";

export function registerExportRoutes(app: Express) {
  app.get(api.projects.graph.path, async (req, res) => {
    try {
      const data = await storage.getProjectExportData(Number(req.params.id));
      // A model's calculated values, worked out over the whole project as the editor
      // shows them, so that the graph can be checked without the editor.
      const views =
        data.project.projectType === "instance"
          ? withCalculatedValues(
              data.views,
              await metamodelKnowledge((data.project.referencedMetamodels as number[] | null) ?? []),
            )
          : data.views;
      res.json(graphFromFlows(views));
    } catch (err) {
      if (err instanceof Error && err.message === "Project not found") {
        return res.status(404).json({ message: "Project not found" });
      }
      console.error("Failed to read the project graph:", err);
      res.status(500).json({ message: "The project could not be read." });
    }
  });

  app.post(api.projects.import.path, async (req, res) => {
    try {
      // A project imported next to one of the same name (a file exported from
      // this workspace, or imported twice) would be impossible to tell apart
      // on the project list: it is marked as imported.
      const result = await importProjectFile(req.body, { userId: req.workspaceUser!.id, markTakenNames: true });
      res.status(201).json({
        project: result.project,
        firstViewId: result.firstViewId,
        createdProjects: result.projects.size,
      });
    } catch (err) {
      if (err instanceof ProjectFileError) {
        return res.status(400).json({ message: err.message });
      }
      console.error("Failed to import a project file:", err);
      res.status(500).json({ message: "The file could not be imported. Nothing was saved." });
    }
  });

  app.post(api.projects.importEcore.path, async (req, res) => {
    try {
      const input = api.projects.importEcore.input.parse(req.body ?? {});
      const { file, notes, existingMetamodels } = await readEcoreImport(input, req.workspaceUser!.id, async (project) =>
        Boolean(await projectRole(project, req.workspaceUser!)),
      );
      const result = await importProjectFile(file, { userId: req.workspaceUser!.id, markTakenNames: true, existingMetamodels });
      res.status(201).json({
        project: result.project,
        firstViewId: result.firstViewId,
        createdProjects: result.projects.size,
        notes,
      });
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.issues[0].message });
      }
      if (err instanceof EcoreImportError || err instanceof ProjectFileError) {
        return res.status(400).json({ message: err.message });
      }
      console.error("Failed to import an Ecore model:", err);
      res.status(500).json({ message: "The file could not be imported. Nothing was saved." });
    }
  });

  app.get(api.projects.backup.path, async (req, res) => {
    try {
      const backup = await buildWorkspaceBackup(req.workspaceUser!.id, async (project) =>
        Boolean(await projectRole(project, req.workspaceUser!)),
      );
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${backup.filename}"`);
      res.status(200).send(backup.body);
    } catch (err) {
      console.error("Failed to back up the workspace:", err);
      res.status(500).json({ message: "The workspace could not be backed up." });
    }
  });

  app.post(api.projects.export.path, async (req, res) => {
    const projectId = Number(req.params.id);
    try {
      const options = api.projects.export.input.parse(req.body ?? {});
      const file = await buildProjectExport(projectId, options, async (project) =>
        Boolean(await projectRole(project, req.workspaceUser!)),
      );
      res.setHeader("Content-Type", file.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
      res.status(200).send(file.body);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.issues[0].message });
      }
      if (err instanceof ProjectExportError) {
        return res.status(400).json({ message: err.message });
      }
      if (err instanceof Error && err.message === "Project not found") {
        res.status(404).json({ message: "Project not found" });
      } else {
        console.error("Failed to export project:", err);
        res.status(500).json({ message: "Failed to export project" });
      }
    }
  });
}
