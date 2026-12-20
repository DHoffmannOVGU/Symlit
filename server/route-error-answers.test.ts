import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

// What the export, import, sheet, template and library routes answer when a request cannot be
// served: the status and the message the client shows.

const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  seedDemo: false,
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

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

async function newProject(projectType: "metamodel" | "instance") {
  const created = await call("POST", "/api/projects", { name: `A ${projectType}`, projectType });
  assert.equal(created.status, 201);
  return created.json.id as number;
}

test("a sheet the project does not have answers 404", async () => {
  const id = await newProject("instance");
  assert.deepEqual(await call("GET", `/api/projects/${id}/sheets/no-such-sheet`), {
    status: 404,
    json: { message: "Sheet not found" },
  });
  assert.deepEqual(await call("GET", `/api/projects/${id}/sheets/no-such-sheet/xlsx`), {
    status: 404,
    json: { message: "Sheet not found" },
  });
});

test("an invalid sheet to preview answers 400 with the first problem", async () => {
  const id = await newProject("instance");
  const answer = await call("POST", `/api/projects/${id}/sheets/preview`, { id: 5 });
  assert.equal(answer.status, 400);
  assert.equal(typeof answer.json.message, "string");
});

test("an export the project cannot give answers 400 with the reason", async () => {
  const id = await newProject("metamodel");
  assert.deepEqual(await call("POST", `/api/projects/${id}/export`, { format: "xmi" }), {
    status: 400,
    json: { message: "A metamodel is exported as Ecore; XMI is for models." },
  });
  const invalid = await call("POST", `/api/projects/${id}/export`, { format: "pdf" });
  assert.equal(invalid.status, 400);
});

test("a file that is not a project file or not Ecore answers 400 with the reason", async () => {
  const file = await call("POST", "/api/projects/import", { kind: "something else" });
  assert.equal(file.status, 400);
  assert.match(file.json.message, /^Not a valid project file: /);

  const ecore = await call("POST", "/api/projects/import-ecore", { ecore: "<not-ecore/>" });
  assert.deepEqual(ecore, {
    status: 400,
    json: { message: "Not an Ecore model: the file does not start with an EPackage." },
  });
  const unreadable = await call("POST", "/api/projects/import-ecore", { ecore: "<<<" });
  assert.equal(unreadable.status, 400);
  assert.match(unreadable.json.message, /^The Ecore file cannot be read: /);
});

test("a template or library metamodel that does not exist answers 404", async () => {
  assert.deepEqual(await call("POST", "/api/project-templates/no-such-template/projects", {}), {
    status: 404,
    json: { message: "Project template not found" },
  });
  assert.deepEqual(await call("POST", "/api/metamodel-library/no-such-metamodel/copies", {}), {
    status: 404,
    json: { message: "This metamodel is not in the library" },
  });
});
