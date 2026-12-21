import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import { createBrowserAuth, START_PATH, WORKSPACE_COOKIE } from "./browser-auth";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

const sessionSecret = "s".repeat(40);
const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  seedDemo: false,
  localUserName: "Test Engineer",
  allowedHosts: [],
  features: { ai: false },
  auth: { mode: "browser", sessionSecret, newWorkspacesPerHour: 4 },
};

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const auth = createBrowserAuth({ mode: "browser", sessionSecret, newWorkspacesPerHour: 4 });
  const { httpServer } = await createApp(config, { requestLogging: false, auth });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

/** Opens START_PATH like a new browser and returns its workspace cookie. */
async function newBrowser(): Promise<string> {
  const response = await fetch(`${baseUrl}${START_PATH}`, { redirect: "manual" });
  assert.equal(response.status, 302);
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.match(cookie, new RegExp(`^${WORKSPACE_COOKIE}=`));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=2592000/, "30 days");
  return cookie.split(";")[0];
}

test("a browser without a workspace is sent to create one", async () => {
  const response = await fetch(`${baseUrl}/api/auth/me`);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).signInUrl, START_PATH);
});

test("each browser gets its own workspace and sees only its own projects", async () => {
  const alice = await newBrowser();
  const bob = await newBrowser();
  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie: alice } });
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.authKind, "browser");
  assert.equal(body.signOutUrl, undefined, "no sign-out: it would lose the workspace");

  const created = await fetch(`${baseUrl}/api/projects`, {
    method: "POST",
    headers: { cookie: alice, "content-type": "application/json" },
    body: JSON.stringify({ name: "Alice's project", type: "metamodel" }),
  });
  assert.ok(created.ok, await created.clone().text());
  const project = await created.json();
  const asBob = await fetch(`${baseUrl}/api/projects/${project.id}`, { headers: { cookie: bob } });
  assert.equal(asBob.status, 403);
  const bobsList = await (await fetch(`${baseUrl}/api/projects`, { headers: { cookie: bob } })).json();
  assert.equal(bobsList.length, 0);
});

test("a browser that has a workspace keeps it when it opens the start page again", async () => {
  const cookie = await newBrowser();
  const again = await fetch(`${baseUrl}${START_PATH}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(again.status, 302);
  assert.equal(again.headers.get("location"), "/");
  assert.equal(again.headers.get("set-cookie"), null);
});

test("a forged or altered cookie is not accepted", async () => {
  const cookie = await newBrowser();
  const [name, value] = cookie.split("=");
  const [body, mac] = decodeURIComponent(value).split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString());
  const forged = Buffer.from(JSON.stringify({ ...payload, uid: payload.uid + 1 })).toString("base64url");
  const response = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie: `${name}=${encodeURIComponent(`${forged}.${mac}`)}` },
  });
  assert.equal(response.status, 401);
});

test("a browser that does not keep the cookie is told so", async () => {
  const response = await fetch(`${baseUrl}/auth/start/check`, { redirect: "manual" });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /cookie/);
});

test("one address can create only so many workspaces an hour", async () => {
  // Earlier tests used up the limit of 4.
  const response = await fetch(`${baseUrl}${START_PATH}`, { redirect: "manual" });
  assert.equal(response.status, 429);
});
