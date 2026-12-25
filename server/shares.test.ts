import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp, loggedPath } from "./app";
import { createBrowserAuth, START_PATH } from "./browser-auth";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

const auth = { mode: "browser" as const, sessionSecret: "q".repeat(40), newWorkspacesPerHour: 50 };
const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  seedDemo: false,
  localUserName: "Test Engineer",
  allowedHosts: [],
  features: { ai: false },
  auth,
};

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(config, { requestLogging: false, auth: createBrowserAuth(auth) });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

async function newBrowser(): Promise<string> {
  const response = await fetch(`${baseUrl}${START_PATH}`, { redirect: "manual" });
  return (response.headers.get("set-cookie") ?? "").split(";")[0];
}

function as(cookie: string) {
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : undefined, text };
  };
}

test("an owner shares a project; anyone with the link sees it and can copy it; the owner can stop it", async () => {
  const alice = as(await newBrowser());
  const bob = as(await newBrowser());
  const anonymous = as("");

  const created = await alice("POST", "/api/projects", { name: "Brewery", type: "metamodel", description: "Tanks" });
  assert.equal(created.status, 201, created.text);
  const project = created.json;
  const view = await alice("POST", `/api/projects/${project.id}/views`, { name: "Process" });
  assert.ok(view.status < 300, view.text);

  // Not shared yet.
  assert.equal((await bob("PUT", `/api/projects/${project.id}/share`)).status, 403, "only the owner shares");
  const shared = await alice("PUT", `/api/projects/${project.id}/share`);
  assert.equal(shared.status, 200, shared.text);
  const { shareToken, path } = shared.json;
  assert.match(shareToken, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(path, `/s/${shareToken}`);
  // Sharing again keeps the same link.
  assert.equal((await alice("PUT", `/api/projects/${project.id}/share`)).json.shareToken, shareToken);

  const summary = await anonymous("GET", `/api/shares/${shareToken}`);
  assert.equal(summary.status, 200, summary.text);
  assert.equal(summary.json.name, "Brewery");
  assert.equal(summary.json.description, "Tanks");
  assert.ok(summary.json.diagrams.some((d: { name: string }) => d.name === "Process"));
  assert.equal(summary.text.includes(shareToken), false);

  const file = await anonymous("GET", `/api/shares/${shareToken}/file`);
  assert.equal(file.status, 200);
  assert.equal(file.text.includes(shareToken), false, "a file must not carry the link");
  assert.equal(file.json.project.name, "Brewery");

  // Bob copies it into his workspace; changes to the copy are his alone.
  const copy = await bob("POST", "/api/projects/import", file.json);
  assert.equal(copy.status, 201, copy.text);
  assert.notEqual(copy.json.project.id, project.id);
  assert.equal(copy.json.project.shareToken, null);

  // Nothing can be changed through the link.
  assert.equal((await anonymous("PATCH", `/api/projects/${project.id}`, { name: "X" })).status, 401);
  assert.equal((await anonymous("DELETE", `/api/shares/${shareToken}`)).status, 401);

  assert.equal((await alice("DELETE", `/api/projects/${project.id}/share`)).status, 204);
  assert.equal((await anonymous("GET", `/api/shares/${shareToken}`)).status, 404);
  assert.equal((await anonymous("GET", `/api/shares/${shareToken}/file`)).status, 404);
});

test("a link's page and answers stay out of search engines, and its token out of the log", async () => {
  const alice = as(await newBrowser());
  const project = (await alice("POST", "/api/projects", { name: "Quiet", type: "metamodel" })).json;
  const { shareToken, path } = (await alice("PUT", `/api/projects/${project.id}/share`)).json;
  for (const address of [path, `/api/shares/${shareToken}`]) {
    assert.equal((await fetch(`${baseUrl}${address}`)).headers.get("x-robots-tag"), "noindex", address);
  }
  assert.equal(loggedPath(`/api/shares/${shareToken}/views/3/flow`), "/api/shares/…/views/3/flow");
  assert.equal(loggedPath(`/api/shares/${shareToken}`), "/api/shares/…");
  assert.equal(loggedPath("/api/projects/3"), "/api/projects/3");
});

test("an unknown or malformed link answers 404", async () => {
  const anonymous = as("");
  assert.equal((await anonymous("GET", "/api/shares/AAAAAAAAAAAAAAAAAAAAAA")).status, 404);
  assert.equal((await anonymous("GET", "/api/shares/x")).status, 404);
});

test("the live view reads the shared project and its metamodels, nothing else, nothing that changes", async () => {
  const alice = as(await newBrowser());
  const metamodel = (await alice("POST", "/api/projects", { name: "Plant types", type: "metamodel" })).json;
  const metamodelView = (await alice("POST", `/api/projects/${metamodel.id}/views`, { name: "Types" })).json;
  const other = (await alice("POST", "/api/projects", { name: "Not shared", type: "metamodel" })).json;
  const model = (
    await alice("POST", "/api/projects", { name: "Plant A", type: "instance", referencedMetamodels: [metamodel.id] })
  ).json;
  const view = (await alice("POST", `/api/projects/${model.id}/views`, { name: "Layout" })).json;
  const { shareToken } = (await alice("PUT", `/api/projects/${model.id}/share`)).json;
  // The metamodel has a link of its own: a visitor of the model must not learn it.
  await alice("PUT", `/api/projects/${metamodel.id}/share`);

  const viewer = async (method: string, path: string, token = shareToken) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { "x-symlit-share": token, "content-type": "application/json" },
      body: method === "GET" ? undefined : "{}",
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : undefined };
  };

  const live = await viewer("GET", `/api/shares/${shareToken}/project`);
  assert.equal(live.status, 200);
  assert.deepEqual(live.json.referencedMetamodels, [{ id: metamodel.id, name: "Plant types" }]);
  assert.deepEqual(live.json.views.map((v: { id: number }) => v.id), [view.id]);
  const flow = await viewer("GET", `/api/shares/${shareToken}/views/${view.id}/flow`);
  assert.equal(flow.status, 200);
  assert.equal(flow.json.exists, true);
  assert.equal((await viewer("GET", `/api/shares/${shareToken}/views/${metamodelView.id}/flow`)).status, 404);

  assert.equal((await viewer("GET", `/api/projects/${model.id}`)).status, 200);
  const shownMetamodel = await viewer("GET", `/api/projects/${metamodel.id}`);
  assert.equal(shownMetamodel.status, 200);
  assert.equal(shownMetamodel.json.shareToken, null);
  assert.equal((await viewer("GET", `/api/projects/${metamodel.id}/views`)).status, 200);
  assert.equal((await viewer("GET", `/api/views/${metamodelView.id}/flow`)).status, 200);
  assert.equal((await viewer("GET", `/api/views/${view.id}`)).status, 200);

  assert.equal((await viewer("GET", `/api/projects/${other.id}`)).status, 404, "outside the shared project");
  assert.equal((await viewer("GET", "/api/projects")).status, 401, "not the owner's list");
  assert.equal((await viewer("GET", `/api/projects/${model.id}/timeline`)).status, 401, "only what the view needs");
  assert.equal((await viewer("PATCH", `/api/projects/${model.id}`)).status, 401);
  assert.equal((await viewer("POST", `/api/projects/${model.id}/views`)).status, 401);
  assert.equal((await viewer("GET", `/api/projects/${model.id}`, "AAAAAAAAAAAAAAAAAAAAAA")).status, 404);

  await alice("DELETE", `/api/projects/${model.id}/share`);
  assert.equal((await viewer("GET", `/api/projects/${model.id}`)).status, 404);
});

test("a link names the metamodels its project builds on, and opens those they build on too", async () => {
  const alice = as(await newBrowser());
  const project = (name: string, projectType: string, referencedMetamodels: number[] = []) =>
    alice("POST", "/api/projects", { name, projectType, referencedMetamodels }).then((answer) => answer.json);
  const base = await project("Base types", "metamodel");
  const plant = await project("Plant types", "metamodel", [base.id]);
  const model = await project("Plant B", "instance", [plant.id]);
  const { shareToken } = (await alice("PUT", `/api/projects/${model.id}/share`)).json;

  const summary = await as("")("GET", `/api/shares/${shareToken}`);
  assert.deepEqual(summary.json.metamodels, ["Plant types"]);
  const live = await as("")("GET", `/api/shares/${shareToken}/project`);
  assert.deepEqual(live.json.referencedMetamodels, [{ id: plant.id, name: "Plant types" }]);
  const read = (id: number) =>
    fetch(`${baseUrl}/api/projects/${id}`, { headers: { "x-symlit-share": shareToken } }).then((r) => r.status);
  assert.equal(await read(base.id), 200, "a metamodel further down is opened too");
});
