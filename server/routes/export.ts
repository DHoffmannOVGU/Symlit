import type { Express } from "express";
import { api } from "@shared/routes";
import { projectRole } from "../auth";
import { sendError } from "../http-guards";
import { buildProjectExport, readEcoreImport } from "../services/project-export";
import { compareFileMetamodels, importProjectFile } from "../services/project-import";
import { buildWorkspaceBackup } from "../services/workspace-backup";
import { readBalanceSpaces } from "@shared/balance-spaces";
import { graphFromFlows, withCalculatedValues } from "@shared/related-formula";
import { metamodelKnowledge } from "../services/relationship-links";
import { storage } from "../storage";
import { projectBalances } from "../services/balance-spaces";
import { availableSheets, fillSheet, projectSheetTable, sheetTableXlsx } from "../services/sheets";

// Errors are answered by `sendError`: invalid input 400, `ProjectFileError`, `EcoreImportError` and
// `ProjectExportError` 400, a missing project or sheet (`NotFoundError`) 404, anything else 500 with
// the route's own message.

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
              await metamodelKnowledge((data.project.referencedMetamodels as number[] | null) ?? [], data.project.valueLists),
              readBalanceSpaces(data.project.balanceSpaces),
            )
          : data.views;
      res.json(graphFromFlows(views));
    } catch (err) {
      sendError(res, err, "The project could not be read.");
    }
  });

  app.get(api.projects.sheets.path, async (req, res) => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });
    res.json(await availableSheets(project));
  });

  app.get(api.projects.balances.path, async (req, res) => {
    try {
      res.json(await projectBalances(Number(req.params.id)));
    } catch (err) {
      sendError(res, err, "The balance spaces could not be added up.");
    }
  });

  app.post(api.projects.balancesPreview.path, async (req, res) => {
    try {
      res.json(await projectBalances(Number(req.params.id), api.projects.balancesPreview.input.parse(req.body ?? [])));
    } catch (err) {
      sendError(res, err, "The balance spaces could not be added up.");
    }
  });

  /** `?from=<project>` names the project that defines the sheet, when two share an id. */
  const sheetTableOf = (req: { params: Record<string, string>; query: Record<string, unknown> }) => {
    const from = Number(req.query.from);
    return projectSheetTable(Number(req.params.id), req.params.sheetId, Number.isInteger(from) && from > 0 ? from : undefined);
  };
  const sheetFailed = "The sheet could not be filled in.";

  app.post(api.projects.sheetPreview.path, async (req, res) => {
    try {
      res.json(await fillSheet(Number(req.params.id), api.projects.sheetPreview.input.parse(req.body ?? {})));
    } catch (err) {
      sendError(res, err, sheetFailed);
    }
  });

  app.get(api.projects.sheetTable.path, async (req, res) => {
    try {
      res.json(await sheetTableOf(req));
    } catch (err) {
      sendError(res, err, sheetFailed);
    }
  });

  app.get(api.projects.sheetXlsx.path, async (req, res) => {
    try {
      const table = await sheetTableOf(req);
      const project = await storage.getProject(Number(req.params.id));
      const body = await sheetTableXlsx(table, project?.name ?? "");
      const safeName = `${project?.name ?? "project"}-${table.name}`.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName || "sheet"}.xlsx"`);
      res.status(200).send(body);
    } catch (err) {
      sendError(res, err, sheetFailed);
    }
  });

  app.post(api.projects.checkImport.path, async (req, res) => {
    try {
      const compared = await compareFileMetamodels(req.body, req.workspaceUser!.id);
      res.json({
        metamodels: compared.map(({ name, match, difference }) => ({
          name,
          ...(match ? { existing: { id: match.project.id, name: match.project.name } } : {}),
          ...(difference ? { difference } : {}),
        })),
      });
    } catch (err) {
      sendError(res, err, "The file could not be read.");
    }
  });

  app.post(api.projects.import.path, async (req, res) => {
    try {
      // A project imported next to one of the same name (a file exported from
      // this workspace, or imported twice) would be impossible to tell apart
      // on the project list: it is marked as imported.
      const result = await importProjectFile(req.body, {
        userId: req.workspaceUser!.id,
        markTakenNames: true,
        useOwnMetamodels: req.query.useOwnMetamodels === "true",
      });
      res.status(201).json({
        project: result.project,
        firstViewId: result.firstViewId,
        createdProjects: result.projects.size,
        usedMetamodels: result.usedMetamodels.map((project) => project.name),
      });
    } catch (err) {
      sendError(res, err, "The file could not be imported. Nothing was saved.");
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
      sendError(res, err, "The file could not be imported. Nothing was saved.");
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
      sendError(res, err, "The workspace could not be backed up.");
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
      res.status(200).send(file.bytes ?? file.body);
    } catch (err) {
      sendError(res, err, "Failed to export project");
    }
  });
}
