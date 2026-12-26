import type { Express, Request } from "express";
import { api } from "@shared/routes";
import { isDatabaseId, sendError } from "../http-guards";
import { recordRelationshipLinks } from "../services/relationship-links";
import { refreshFollowedProjects } from "../services/type-formula-follow";
import { storage } from "../storage";
import {
  createSessionGroup,
  deleteGroup,
  endGroup,
  getTimeline,
  moveSteps,
  restoreTimeline,
  startDomain,
  startSession,
  timelineFlowAt,
  updateGroup,
} from "../services/timeline";

/** `:step` is a step's id, or 0 for the state before the first step. */
function stepOf(req: Request): number | null {
  const value = String(req.params.step);
  return value === "0" || isDatabaseId(value) ? Number(value) : null;
}

export function registerTimelineRoutes(app: Express) {
  app.get(api.timeline.get.path, async (req, res) => {
    res.json(await getTimeline(Number(req.params.projectId)));
  });

  app.get(api.timeline.flow.path, async (req, res) => {
    const step = stepOf(req);
    if (step === null) return res.status(404).json({ message: "Step not found" });
    try {
      res.json(await timelineFlowAt(Number(req.params.projectId), Number(req.params.viewId), step));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.timeline.restore.path, async (req, res) => {
    const step = stepOf(req);
    if (step === null) return res.status(404).json({ message: "Step not found" });
    try {
      const projectId = Number(req.params.projectId);
      // As before a save that renames a metamodel relationship: the ones made from it are found by the link they record.
      if ((await storage.getProject(projectId))?.projectType === "metamodel") await recordRelationshipLinks();
      const { followed, ...restored } = await restoreTimeline(projectId, step);
      const followedTypeChanges = followed.size > 0 ? await refreshFollowedProjects(followed) : 0;
      res.json({ ...restored, followedTypeChanges });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.timeline.startSession.path, async (req, res) => {
    try {
      const input = api.timeline.startSession.input.parse(req.body ?? {});
      res.status(201).json(await startSession(Number(req.params.projectId), input.name));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.timeline.startDomain.path, async (req, res) => {
    try {
      const input = api.timeline.startDomain.input.parse(req.body);
      res.status(201).json(await startDomain(Number(req.params.projectId), input));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.timeline.createSessionGroup.path, async (req, res) => {
    try {
      const input = api.timeline.createSessionGroup.input.parse(req.body);
      res.status(201).json(await createSessionGroup(Number(req.params.projectId), input));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.timeline.moveSteps.path, async (req, res) => {
    try {
      const input = api.timeline.moveSteps.input.parse(req.body);
      res.json(await moveSteps(Number(req.params.projectId), input));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch(api.timeline.updateGroup.path, async (req, res) => {
    try {
      const input = api.timeline.updateGroup.input.parse(req.body);
      res.json(await updateGroup(Number(req.params.projectId), Number(req.params.groupId), input));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.timeline.endGroup.path, async (req, res) => {
    try {
      res.json(await endGroup(Number(req.params.projectId), Number(req.params.groupId)));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete(api.timeline.deleteGroup.path, async (req, res) => {
    try {
      await deleteGroup(Number(req.params.projectId), Number(req.params.groupId));
      res.status(204).send();
    } catch (err) {
      sendError(res, err);
    }
  });
}
