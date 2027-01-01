import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { api } from "@shared/routes";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";
import { storage } from "./storage";

/**
 * `authorizeWorkspaceApi` (server/auth.ts) finds the project a request targets from the start of
 * its path only: `/api/projects/:id`, `/api/views/:id` or `/api/nodes/:id`. These tests walk every
 * route of the contract (shared/routes.ts), so that a new route is either checked for ownership
 * or listed below as one that needs no project.
 */

/** Routes that target no single project: they act on the user's own workspace, or on nothing stored. */
const WORKSPACE_ROUTES = new Set([
  "GET /api/config",
  "GET /api/auth/me",
  "GET /api/projects",
  "POST /api/projects",
  "POST /api/projects/import",
  // Reads the file it is sent and the user's own metamodels.
  "POST /api/projects/import/check",
  "POST /api/projects/import-ecore",
  "GET /api/metamodel-library",
  "POST /api/metamodel-library/:libraryId/copies",
  "POST /api/tutorial",
  "DELETE /api/tutorial",
  "POST /api/tutorial/:tutorial",
  "DELETE /api/tutorial/:tutorial",
  // Added by the workspace backup (#205); listed ahead so that whichever lands second stays green.
  "GET /api/workspace/backup",
  // Public share links: no account, read only, answer only for a shared project (shares.test.ts).
  "GET /api/shares/:token",
  "GET /api/shares/:token/file",
  "GET /api/shares/:token/project",
  "GET /api/shares/:token/views/:viewId/flow",
]);

const OWNED_PREFIX = /^\/api\/(projects|views|nodes)\/:[A-Za-z]+(\/|$)/;

type Route = { method: string; path: string };

function contractRoutes(node: unknown, acc: Route[] = []): Route[] {
  if (node && typeof node === "object") {
    const route = node as { method?: unknown; path?: unknown };
    if (typeof route.method === "string" && typeof route.path === "string") {
      acc.push({ method: route.method.toUpperCase(), path: route.path });
    } else {
      for (const value of Object.values(node)) contractRoutes(value, acc);
    }
  }
  return acc;
}

const routes = contractRoutes(api);

const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  localUserName: "Test Engineer",
  allowedHosts: [],
  features: { ai: false },
};

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(config, { requestLogging: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

describe("route authorization", () => {
  test("every route either targets a project, view or element, or is listed as a workspace route", () => {
    const unlisted = routes
      .filter((route) => !OWNED_PREFIX.test(route.path))
      .map((route) => `${route.method} ${route.path}`)
      .filter((key) => !WORKSPACE_ROUTES.has(key));
    assert.deepEqual(
      unlisted,
      [],
      "These routes are not checked for ownership by authorizeWorkspaceApi. Put them under " +
        "/api/projects/:id, /api/views/:id or /api/nodes/:id, or list them in WORKSPACE_ROUTES if they target no project.",
    );
  });

  test("every project, view and element route refuses another user's project and changes nothing", async () => {
    const stranger = await storage.getOrCreateUser("route-authorization-stranger");
    const project = await storage.createProject({ userId: stranger.id, name: "Not mine", projectType: "metamodel" });
    const view = await storage.createView({ projectId: project.id, name: "Hidden" });
    const node = { id: "foreign-node", type: "part", position: { x: 0, y: 0 }, data: { label: "Secret", type: "Object" } };
    await storage.syncFlow(view.id, [node], []);

    const resourceOf: Record<string, string> = { projects: String(project.id), views: String(view.id), nodes: node.id };
    const otherParams: Record<string, string> = {
      viewId: String(view.id),
      nodeId: node.id,
      patternId: String(view.id),
      groupId: "1",
      step: "0",
    };

    const owned = routes.filter((route) => OWNED_PREFIX.test(route.path));
    assert.ok(owned.length > 30, `found ${owned.length} owned routes`);
    for (const route of owned) {
      const [, , prefix, first, ...rest] = route.path.split("/");
      const path = ["", "api", prefix, resourceOf[prefix], ...rest.map((part) => (part.startsWith(":") ? otherParams[part.slice(1)] : part))].join("/");
      assert.ok(first.startsWith(":") && !path.includes("undefined"), `${route.path}: a parameter has no test value`);
      const response = await fetch(`${baseUrl}${path}`, {
        method: route.method,
        headers: route.method === "GET" ? undefined : { "Content-Type": "application/json" },
        body: route.method === "GET" ? undefined : "{}",
      });
      assert.equal(response.status, 403, `${route.method} ${route.path} -> ${response.status} ${await response.text()}`);
    }

    assert.ok(await storage.getProject(project.id), "the project is still there");
    assert.ok(await storage.getView(view.id), "the diagram is still there");
    assert.equal((await storage.getFlow(view.id)).nodes.length, 1, "the element is still there");
  });

  test("another user's project is refused however its path is written, and an own element does not stand in for it", async () => {
    const stranger = await storage.getOrCreateUser("route-spelling-stranger");
    const project = await storage.createProject({ userId: stranger.id, name: "Not mine", projectType: "metamodel" });
    const view = await storage.createView({ projectId: project.id, name: "Hidden" });
    const element = (id: string) => ({ id, type: "part", position: { x: 0, y: 0 }, data: { label: id } });
    await storage.syncFlow(view.id, [element("aliens")], []);
    // An own element whose id, as written in a path, reads as the other's.
    const own = await storage.createProject({ userId: (await storage.getOrCreateUser("local")).id, name: "Mine", projectType: "metamodel" });
    const ownView = await storage.createView({ projectId: own.id, name: "Mine" });
    await storage.syncFlow(ownView.id, [element("%61liens")], []);

    // `fetch` tidies paths up, so these are sent as they are.
    const { port } = new URL(baseUrl);
    const status = (method: string, path: string) =>
      new Promise<number>((resolve, reject) => {
        const request = http.request({ host: "127.0.0.1", port, method, path }, (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode!));
        });
        request.on("error", reject);
        request.end();
      });
    const encoded = (id: number) => Array.from(String(id), (digit) => `%3${digit}`).join("");
    const paths = [
      `/api/Projects/${project.id}`,
      `/API/projects/${project.id}`,
      `/api/projects/${encoded(project.id)}`,
      `/api/projects/${project.id}%23`,
      `/api/projects/${project.id}#x`,
      `/api//projects/${project.id}`,
      `${baseUrl}/api/projects/${project.id}`,
      `/api/Views/${view.id}`,
      `/api/views/${encoded(view.id)}/flow`,
      `${baseUrl}/api/views/${view.id}/flow`,
      "/api/Nodes/aliens",
      "/api/nodes/%61liens",
    ];
    for (const path of paths) {
      for (const method of ["GET", "DELETE"]) {
        const answered = await status(method, path);
        assert.ok(answered === 403 || answered === 404, `${method} ${path} -> ${answered}`);
      }
    }
    assert.ok(await storage.getProject(project.id), "the project is still there");
    assert.ok(await storage.getView(view.id), "the diagram is still there");
    assert.equal(await status("GET", "/api/projects/%E0%A4%A"), 400, "a path that cannot be decoded");
    assert.equal(await status("GET", `/api/projects/${encoded(own.id)}`), 200, "the own project, written the same way");
  });

  test("a diagram stays in its project, whatever an update says", async () => {
    const other = await storage.getOrCreateUser("route-authorization-other");
    const theirs = await storage.createProject({ userId: other.id, name: "Theirs", projectType: "instance" });
    const request = (method: string, path: string, body: unknown) =>
      fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const mine = await (await request("POST", "/api/projects", { name: "Mine", projectType: "instance" })).json();
    const view = await (await request("POST", `/api/projects/${mine.id}/views`, { name: "Diagram" })).json();
    for (const body of [{ projectId: theirs.id }, { projectId: theirs.id, name: "Renamed" }]) {
      const answer = await request("PATCH", `/api/views/${view.id}`, body);
      assert.equal(answer.status, 200);
      assert.equal((await answer.json()).projectId, mine.id);
    }
    assert.deepEqual(await storage.getViews(theirs.id), []);
    assert.equal((await storage.getView(view.id))?.name, "Renamed");
  });
});
