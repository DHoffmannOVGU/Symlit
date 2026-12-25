import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import type { Server } from "node:http";
import { isDatabaseId } from "./http-guards";
import { storage } from "./storage";
import type { WorkspaceRole } from "@shared/authorization";
import type { Project, User } from "@shared/schema";

declare global {
  // Express request augmentation must use the global namespace.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      workspaceUser?: User;
      workspaceRole?: WorkspaceRole;
      authKind?: string;
      /** Read through a public share link: GET only, see SHARE_VIEW_ROUTES. */
      shareView?: boolean;
    }
  }
}

export const LOCAL_USERNAME = "local";

/**
 * How requests are tied to a user. The local edition uses `createLocalAuth`;
 * a hosted deployment supplies its own provider through `server/auth-provider.ts`
 * and leaves the rest of the server untouched.
 */
export interface AuthProvider {
  /** Reported to the client as `authKind`, e.g. "local" or "replit". */
  kind: string;
  /**
   * Mounts whatever sign-in needs (session middleware, login and callback
   * routes, a redirect for signed-out page loads). Runs before the API and
   * before the client is served.
   */
  setup?: (app: Express, httpServer: Server) => void | Promise<void>;
  /**
   * Sets `req.workspaceUser` and `req.workspaceRole` for signed-in requests.
   * Leaving them unset makes the API answer 401.
   */
  attachUser: RequestHandler;
  /** Owner of the demo project seeded at startup; omit to skip that seeding. */
  resolveSeedOwner?: () => Promise<User>;
  /** Where the client sends a signed-out browser. */
  signInUrl?: string;
  /** Shown as a sign-out link when set. */
  signOutUrl?: string;
}

/**
 * The local edition is single-user: every request acts as one implicit local
 * owner. The user row is created on first use and cached for the process.
 */
export function createLocalAuth(displayName: string): AuthProvider & {
  resolveLocalUser: () => Promise<User>;
} {
  let cached: User | undefined;

  const resolveLocalUser = async (): Promise<User> => {
    if (cached) return cached;
    const user = await storage.getOrCreateUser(LOCAL_USERNAME);
    cached =
      user.displayName === displayName
        ? user
        : await storage.updateUserDisplayName(user.id, displayName);
    return cached;
  };

  const attachLocalUser: RequestHandler = async (req, _res, next) => {
    try {
      req.workspaceUser = await resolveLocalUser();
      req.workspaceRole = "admin";
      req.authKind = "local";
      next();
    } catch (error) {
      next(error);
    }
  };

  return {
    kind: "local",
    attachUser: attachLocalUser,
    resolveSeedOwner: resolveLocalUser,
    resolveLocalUser,
  };
}

/** Owners administer their own projects; nobody else has access. */
export async function projectRole(
  project: Project,
  user: User,
): Promise<WorkspaceRole | null> {
  return project.userId === user.id ? "admin" : null;
}

async function requireProjectAccess(req: Request, res: Response, projectId: number) {
  if (!req.workspaceUser) {
    res.status(401).json({ message: "Authentication required" });
    return null;
  }
  const project = await storage.getProject(projectId);
  if (!project) {
    res.status(404).json({ message: "Project not found" });
    return null;
  }
  const role = await projectRole(project, req.workspaceUser);
  if (!role) {
    res.status(403).json({ message: "You do not have access to this project" });
    return null;
  }
  req.workspaceRole = role;
  return project;
}

/** The path as Express reads it to choose the route, so that both always see the same one. */
const requestPath = (req: Request) => `${req.baseUrl}${req.path}`;

/** The path's parts, decoded as Express decodes route parameters. Null when one cannot be decoded. */
function pathParts(req: Request): string[] | null {
  try {
    return requestPath(req).split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
}

/** What follows `/api/projects/` without being a project's id: files that become new projects. */
const PROJECT_ACTIONS = new Set(["import", "import-ecore"]);

/**
 * The project a request targets: directly, or through a view or node id. A
 * project, view or node that cannot be told from the path is not found: only
 * a path that names none of them targets no project.
 */
async function targetProjectId(
  parts: string[],
): Promise<{ projectId?: number; notFound?: string }> {
  if (parts[1] === "projects" && parts[2] && !PROJECT_ACTIONS.has(parts[2])) {
    return isDatabaseId(parts[2]) ? { projectId: Number(parts[2]) } : { notFound: "Not Found" };
  }
  if (parts[1] === "views" && parts[2]) {
    if (!isDatabaseId(parts[2])) return { notFound: "Diagram not found" };
    const view = await storage.getView(Number(parts[2]));
    return view ? { projectId: view.projectId } : { notFound: "Diagram not found" };
  }
  if (parts[1] === "nodes" && parts[2]) {
    const node = await storage.getNodeById(String(parts[2]));
    return node ? { projectId: node.projectId } : { notFound: "Element not found" };
  }
  return {};
}

/**
 * What the live view of a public share link reads (with the `X-Symlit-Share`
 * header): the project, its diagrams and their content, for the shared project
 * and the metamodels it builds on. Nothing else, and nothing that changes.
 */
const SHARE_VIEW_ROUTES = [
  /^\/api\/projects\/\d+$/,
  /^\/api\/projects\/\d+\/views$/,
  /^\/api\/views\/\d+$/,
  /^\/api\/views\/\d+\/flow$/,
];

/** A share link's token: 128 random bits, base64url (see `routes/shares.ts`). */
export const isShareToken = (token: string) => /^[A-Za-z0-9_-]{22}$/.test(token);

/** What a share link opens: its project, and that project with the metamodels it builds on (also further down), all of its owner. */
export interface Share {
  project: Project;
  /** By id: the shared project and those metamodels. */
  projects: Map<number, Project>;
}

export async function readShare(token: string): Promise<Share | null> {
  if (!isShareToken(token)) return null;
  const project = await storage.getProjectByShareToken(token);
  if (!project) return null;
  const projects = new Map<number, Project>([[project.id, project]]);
  const queue = [...((project.referencedMetamodels as number[] | null) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (projects.has(id)) continue;
    const metamodel = await storage.getProject(id);
    if (!metamodel || metamodel.userId !== project.userId) continue;
    projects.set(id, metamodel);
    queue.push(...((metamodel.referencedMetamodels as number[] | null) ?? []));
  }
  return { project, projects };
}

/**
 * Resolves the project a request targets (directly, or through a view or
 * node id) and checks that the current user owns it. Resource ownership is
 * checked here instead of trusting ids supplied by the browser.
 */
export function authorizeWorkspaceApi(signInUrl?: string): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const parts = pathParts(req);
    if (!parts) return res.status(400).json({ message: "Invalid path" });
    if (parts[1] === "config" || (parts[1] === "auth" && parts[2] === "me")) {
      return next();
    }
    // Public share links need no account; their routes only read a shared project.
    if (parts[1] === "shares" && req.method === "GET") return next();
    const shareToken = req.header("x-symlit-share");
    const path = requestPath(req);
    if (shareToken && req.method === "GET" && SHARE_VIEW_ROUTES.some((route) => route.test(path))) {
      try {
        const [share, target] = await Promise.all([readShare(shareToken), targetProjectId(parts)]);
        if (!share || target.projectId === undefined || !share.projects.has(target.projectId)) {
          return res.status(404).json({ message: "This link is not shared (anymore)." });
        }
        req.shareView = true;
        req.workspaceRole = "viewer";
        return next();
      } catch (error) {
        return next(error);
      }
    }

    if (!req.workspaceUser) {
      return res.status(401).json({ message: "Authentication required", signInUrl });
    }

    try {
      const target = await targetProjectId(parts);
      if (target.notFound) return res.status(404).json({ message: target.notFound });
      const projectId = target.projectId;

      if (projectId !== undefined) {
        const project = await requireProjectAccess(req, res, projectId);
        if (!project) return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
