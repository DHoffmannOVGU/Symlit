import { randomUUID } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import type { AuthProvider } from "./auth";
import type { User } from "@shared/schema";
import type { BrowserAuthConfig } from "./config";
import { readCookie, returnPath, setCookie, sign, userKey, verify } from "./session-cookie";
import { storage } from "./storage";

export const WORKSPACE_COOKIE = "symlit_workspace";
export const START_PATH = "/auth/start";
const CHECK_PATH = "/auth/start/check";
/** The cookie lasts 30 days from the last use: it is renewed while the workspace is used. */
const COOKIE_DAYS = 30;
/** Renew the cookie at most once a day. */
const RENEW_AFTER_MS = 86_400_000;
/**
 * Cookies written before they had a `key` are read when they are older than this, and renewed
 * with one: the cookie is the only way back to a workspace. None is left 30 days later.
 */
const KEY_SINCE = Date.UTC(2027, 0, 1);

type WorkspaceCookie = { uid: number; key?: string; iat: number; exp: number };

/**
 * The hosted edition without a login: the first visit of a browser creates a
 * user (an account for that browser) and a signed cookie that ties the
 * browser to it. Everything is stored on the server, as with sign-in; the
 * cookie is the only key, so "Back up all" is how a workspace moves to
 * another browser.
 */
export function createBrowserAuth(config: BrowserAuthConfig): AuthProvider {
  // New workspaces per address and hour, so a script cannot fill the database.
  const created = new Map<string, number[]>();
  const mayCreate = (address: string) => {
    const now = Date.now();
    const recent = (created.get(address) ?? []).filter((at) => now - at < 3_600_000);
    if (recent.length >= config.newWorkspacesPerHour) {
      created.set(address, recent);
      return false;
    }
    recent.push(now);
    created.set(address, recent);
    if (created.size > 10_000) {
      for (const [key, times] of created) {
        if (times.every((at) => now - at >= 3_600_000)) created.delete(key);
      }
    }
    return true;
  };

  const writeCookie = (req: Request, res: Response, user: User) => {
    const now = Date.now();
    setCookie(
      res,
      WORKSPACE_COOKIE,
      sign(config.sessionSecret, {
        uid: user.id,
        key: userKey(config.sessionSecret, user.username),
        iat: now,
        exp: now + COOKIE_DAYS * 86_400_000,
      }),
      { maxAgeSeconds: COOKIE_DAYS * 86_400, path: "/", secure: req.secure },
    );
  };

  const readWorkspace = (req: Request) =>
    verify<WorkspaceCookie>(config.sessionSecret, readCookie(req, WORKSPACE_COOKIE));

  /** The user a cookie was written for. */
  const userOf = async (workspace: WorkspaceCookie | null) => {
    const user = workspace ? await storage.getUserById(workspace.uid) : undefined;
    if (!workspace || !user?.username.startsWith("browser:")) return undefined;
    const known =
      workspace.key === undefined
        ? workspace.iat < KEY_SINCE
        : workspace.key === userKey(config.sessionSecret, user.username);
    return known ? user : undefined;
  };

  const start: RequestHandler = async (req, res, next) => {
    try {
      // A browser that already has a workspace keeps it.
      const existing = readWorkspace(req);
      const then = returnPath(req.query.then);
      if (await userOf(existing)) return res.redirect(then);
      if (!mayCreate(req.ip ?? "unknown")) {
        return res
          .status(429)
          .type("text/plain")
          .send("Too many new workspaces from this address. Please try again in an hour.");
      }
      const user = await storage.getOrCreateUser(`browser:${randomUUID()}`);
      writeCookie(req, res, user);
      // Check that the browser kept the cookie, so one that blocks cookies is told so
      // instead of being sent round in a circle.
      res.redirect(`${CHECK_PATH}?then=${encodeURIComponent(then)}`);
    } catch (error) {
      next(error);
    }
  };

  const attachUser: RequestHandler = async (req, res, next) => {
    try {
      const workspace = readWorkspace(req);
      const user = await userOf(workspace);
      if (workspace && user) {
        req.workspaceUser = user;
        req.workspaceRole = "admin";
        if (workspace.key === undefined || Date.now() - workspace.iat > RENEW_AFTER_MS) writeCookie(req, res, user);
      }
      next();
    } catch (error) {
      next(error);
    }
  };

  return {
    kind: "browser",
    // A browser without a workspace is sent here, which creates one.
    signInUrl: START_PATH,
    setup(app) {
      // Behind Replit's (or any) proxy: req.secure and req.ip come from it.
      app.set("trust proxy", 1);
      app.get(START_PATH, start);
      app.get(CHECK_PATH, (req, res) => {
        if (readWorkspace(req)) return res.redirect(returnPath(req.query.then));
        res
          .status(400)
          .type("text/plain")
          .send(
            "This browser did not keep Symlit's cookie. Symlit stores your workspace on the server " +
              "and needs one cookie to find it again: allow cookies for this site and reload.",
          );
      });
    },
    attachUser,
  };
}
