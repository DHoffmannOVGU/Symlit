import express, { type NextFunction, type Request, type Response } from "express";
import { createServer, type Server } from "node:http";
import { registerRoutes } from "./routes/index";
import { authorizeWorkspaceApi, createLocalAuth, type AuthProvider } from "./auth";
import type { AppConfig } from "./config";
import { catchAsyncRouteErrors, guardLocalApi, rejectInvalidIds, setSecurityHeaders } from "./http-guards";
import { log } from "./log";
import { hasTooManyValues, IMPORT_LIMIT_MB, REQUEST_LIMIT_MB } from "@shared/import-limits";
import { api } from "@shared/routes";

/** A share link opens its project for whoever knows it, so the log leaves its token out. */
export const loggedPath = (path: string) => path.replace(/^(\/api\/shares\/)[^/]+/i, "$1…");

export interface CreatedApp {
  app: express.Express;
  httpServer: Server;
  auth: AuthProvider;
}

/** An import, and the question that comes before it: both send the whole file. */
const IMPORT_PATHS: string[] = [api.projects.import.path, api.projects.checkImport.path];
const isImport = (req: Request) => req.method === "POST" && IMPORT_PATHS.includes(`${req.baseUrl}${req.path}`.replace(/\/$/, "").toLowerCase());

const tooLargeMessage = (req: Request) =>
  isImport(req)
    ? `The file is too large: an import can have up to ${IMPORT_LIMIT_MB} MB. Import its projects in several files.`
    : `This is too large: up to ${REQUEST_LIMIT_MB} MB can be sent at once. Split a diagram of this size into several.`;

/**
 * Builds the Express application without listening or serving the client.
 * The database must be initialised before requests are handled.
 */
export async function createApp(
  config: AppConfig,
  options: { requestLogging?: boolean; auth?: AuthProvider } = {},
): Promise<CreatedApp> {
  const app = express();
  const httpServer = createServer(app);
  // Idle connections stay open longer than clients keep them (Node's default is 5 s): a client
  // that sends a request on a connection the server is just closing gets a reset, which a
  // browser retries but a script or a test's request does not.
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  const auth = options.auth ?? createLocalAuth(config.localUserName);
  app.locals.auth = { kind: auth.kind, signInUrl: auth.signInUrl, signOutUrl: auth.signOutUrl };

  app.disable("x-powered-by");
  // Paths are matched as written: `/api/Projects` is not `/api/projects`. Set before any
  // route or middleware is added, which is when Express reads it.
  app.enable("case sensitive routing");
  catchAsyncRouteErrors(app);
  rejectInvalidIds(app);
  // The whole app (pages included) is guarded, so a rebound domain gets nothing.
  app.use(guardLocalApi(config.allowedHosts));
  app.use(setSecurityHeaders(auth.kind));

  if (options.requestLogging ?? true) {
    // Log method, path, status and duration only. Response bodies contain
    // model data and are deliberately not written to the log.
    app.use((req, res, next) => {
      if (!req.path.startsWith("/api")) return next();
      const start = Date.now();
      res.on("finish", () => {
        log(`${req.method} ${loggedPath(req.path)} ${res.statusCode} in ${Date.now() - start}ms`);
      });
      next();
    });
  }

  await auth.setup?.(app, httpServer);
  app.use("/api", auth.attachUser);
  app.use("/api", (req, _res, next) => {
    req.authKind ??= auth.kind;
    next();
  });
  app.use("/api", authorizeWorkspaceApi(auth.signInUrl));
  // What a request holds is read once its user is known, and as it was sent: no client of
  // this API compresses it. JSON only: form-encoded bodies are what other sites can post
  // without a CORS preflight. An import can be larger than the rest.
  const readJson = express.json({ limit: `${REQUEST_LIMIT_MB}mb`, inflate: false });
  app.use("/api", (req, res, next) => (isImport(req) ? next() : readJson(req, res, next)));
  app.post(
    IMPORT_PATHS,
    express.json({
      limit: `${IMPORT_LIMIT_MB}mb`,
      inflate: false,
      verify: (_req, _res, body) => {
        if (hasTooManyValues(body)) throw Object.assign(new Error("The file holds too much to import at once. Import its projects in several files."), { status: 413 });
      },
    }),
  );

  await registerRoutes(httpServer, app, config);

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    const details = (typeof err === "object" && err !== null ? err : {}) as {
      status?: number;
      statusCode?: number;
      message?: string;
      type?: string;
    };
    const status = details.status || details.statusCode || 500;
    if (status >= 500) console.error(err);
    if (res.headersSent) return next(err);
    if (details.type === "entity.too.large") return res.status(status).json({ message: tooLargeMessage(req) });
    res.status(status).json({
      message: status >= 500 ? "Internal Server Error" : details.message || "Request failed",
    });
  });

  return { app, httpServer, auth };
}
