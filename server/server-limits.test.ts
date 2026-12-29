import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import type { Server } from "node:http";
import { createApp } from "./app";
import { createBrowserAuth, START_PATH } from "./browser-auth";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { addressKey, hourlyLimit } from "./hourly-limit";
import { createTestDatabase } from "./testing/test-db";

const auth = { mode: "browser" as const, sessionSecret: "l".repeat(40), newWorkspacesPerHour: 50 };
const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  seedDemo: false,
  localUserName: "Test Engineer",
  allowedHosts: [],
  features: { ai: true },
};

let database: DatabaseHandle;
const servers: Server[] = [];
let hosted: string;
let local: string;

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

before(async () => {
  database = await createTestDatabase();
  hosted = await listen((await createApp({ ...config, auth, aiRequestsPerHour: 2 }, { requestLogging: false, auth: createBrowserAuth(auth) })).httpServer);
  local = await listen((await createApp(config, { requestLogging: false })).httpServer);
});

after(async () => {
  for (const server of servers) await new Promise((resolve) => server.close(resolve));
  await database.close();
});

async function newBrowser() {
  const response = await fetch(`${hosted}${START_PATH}`, { redirect: "manual" });
  return (response.headers.get("set-cookie") ?? "").split(";")[0];
}

const post = (url: string, body: BodyInit, headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

describe("what a request holds", () => {
  test("is read once its user is known", async () => {
    assert.equal((await post(`${hosted}/api/projects`, "{ no json")).status, 401);
    assert.equal((await post(`${hosted}/api/projects`, "{ no json", { cookie: await newBrowser() })).status, 400);
  });

  test("is not unpacked", async () => {
    const cookie = await newBrowser();
    const packed = gzipSync(JSON.stringify({ name: "Packed", projectType: "instance" }));
    for (const path of ["/api/projects", "/api/projects/import", "/api/projects/import/check"]) {
      assert.equal((await post(`${hosted}${path}`, packed, { cookie, "content-encoding": "gzip" })).status, 415, path);
    }
  });
});

test("pages of the local edition are not shown inside other sites", async () => {
  const page = await fetch(`${local}/api/config`);
  assert.equal(page.headers.get("content-security-policy"), "frame-ancestors 'self'");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal(page.headers.get("cache-control"), "private, no-cache");
});

test("the AI assistant answers an address a number of times an hour in a hosted edition", async () => {
  const input = { prompt: "Add a pump", currentModel: { nodes: [], edges: [] }, messages: [] };
  // Without a key the assistant itself says 503: the request got through to it.
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const ask = async (base: string, cookie: string) => {
      const project = await (await post(`${base}/api/projects`, JSON.stringify({ name: "Plant types", projectType: "metamodel" }), { cookie })).json();
      const view = await (await post(`${base}/api/projects/${project.id}/views`, JSON.stringify({ name: "Types" }), { cookie })).json();
      return (await post(`${base}/api/projects/${project.id}/views/${view.id}/ai/metamodel`, JSON.stringify(input), { cookie })).status;
    };
    // A new workspace is not a new allowance.
    assert.deepEqual([await ask(hosted, await newBrowser()), await ask(hosted, await newBrowser()), await ask(hosted, await newBrowser())], [503, 503, 429]);
    assert.deepEqual([await ask(local, ""), await ask(local, ""), await ask(local, "")], [503, 503, 503]);
  } finally {
    if (key !== undefined) process.env.GEMINI_API_KEY = key;
  }
});

test("an IPv6 network counts as one address", () => {
  assert.equal(addressKey("2001:db8:1:2:aaaa::1"), addressKey("2001:0DB8:1:2::7"));
  assert.notEqual(addressKey("2001:db8:1:2::1"), addressKey("2001:db8:1:3::1"));
  assert.equal(addressKey("::1"), "0:0:0:0::/64");
  assert.equal(addressKey("::ffff:192.0.2.7"), "192.0.2.7");
  assert.equal(addressKey("192.0.2.7"), "192.0.2.7");
  assert.equal(addressKey(undefined), "unknown");
  const may = hourlyLimit(2);
  assert.deepEqual([may("2001:db8::1"), may("2001:db8::2"), may("2001:db8::3"), may("192.0.2.7")], [true, true, false, true]);
});
