import type { Express } from "express";
import { api } from "@shared/routes";
import { sendError } from "../http-guards";
import { duplicateProject } from "../services/project-duplicate";
import { copyLibraryMetamodel, listLibraryMetamodels } from "../services/metamodel-library";
import { createProjectFromTemplate, listProjectTemplates } from "../services/project-templates";

export function registerProjectTemplateRoutes(app: Express) {
  app.get(api.projectTemplates.list.path, (_req, res) => {
    res.json(listProjectTemplates());
  });

  app.post(api.projects.duplicate.path, async (req, res) => {
    try {
      const input = api.projects.duplicate.input.parse(req.body ?? {});
      const result = await duplicateProject(Number(req.params.id), req.workspaceUser!.id, input.name);
      res.status(201).json({ project: result.project, firstViewId: result.firstViewId });
    } catch (err) {
      sendError(res, err, "The project could not be duplicated. Nothing was saved.");
    }
  });

  app.post(api.projectTemplates.create.path, async (req, res) => {
    try {
      const input = api.projectTemplates.create.input.parse(req.body ?? {});
      const result = await createProjectFromTemplate(
        String(req.params.templateId),
        req.workspaceUser!.id,
        input,
      );
      res.status(201).json({
        project: result.project,
        firstViewId: result.firstViewId,
        projects: Array.from(result.projects.values()),
      });
    } catch (err) {
      sendError(res, err, "The project could not be created. Nothing was saved.");
    }
  });

  app.get(api.metamodelLibrary.list.path, (_req, res) => {
    res.json(listLibraryMetamodels());
  });

  app.post(api.metamodelLibrary.copy.path, async (req, res) => {
    try {
      const input = api.metamodelLibrary.copy.input.parse(req.body ?? {});
      const result = await copyLibraryMetamodel(String(req.params.libraryId), req.workspaceUser!.id, input);
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err, "The metamodel could not be copied. Nothing was saved.");
    }
  });
}
