import type { Express } from "express";
import { api } from "@shared/routes";
import { roleCapabilities } from "@shared/authorization";
import { DEFAULT_SOURCE_URL, isHosted, type AppConfig } from "../config";
import { appVersion } from "../version";

export function registerSessionRoutes(app: Express, config: AppConfig) {
  app.get(api.config.get.path, (_req, res) => {
    res.json({
      edition: isHosted(config) ? "hosted" : "local",
      version: appVersion,
      sourceUrl: config.sourceUrl ?? DEFAULT_SOURCE_URL,
      features: config.features,
    });
  });

  app.get(api.auth.me.path, (req, res) => {
    if (!req.workspaceUser || !req.workspaceRole) {
      return res
        .status(401)
        .json({ message: "Authentication required", signInUrl: req.app.locals.auth?.signInUrl });
    }
    res.json({
      user: req.workspaceUser,
      role: req.workspaceRole,
      authKind: req.authKind ?? "local",
      signOutUrl: req.app.locals.auth?.signOutUrl,
      capabilities: roleCapabilities(req.workspaceRole),
    });
  });

}
