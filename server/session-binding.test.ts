import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import { createBrowserAuth, WORKSPACE_COOKIE } from "./browser-auth";
import type { AppConfig, BrowserAuthConfig, OidcAuthConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { createOidcAuth } from "./oidc-auth";
import { sign, userKey } from "./session-cookie";
import { storage } from "./storage";
import { createTestDatabase } from "./testing/test-db";

const secret = "s".repeat(40);
const inThirtyDays = () => Date.now() + 30 * 86_400_000;
const browser: BrowserAuthConfig = { mode: "browser", sessionSecret: secret, newWorkspacesPerHour: 50 };
const oidc: OidcAuthConfig = {
  mode: "oidc",
  issuer: "https://login.example.org",
  clientId: "symlit",
  scopes: "openid",
  publicUrl: "https://symlit.example.org",
  sessionSecret: secret,
  allowedEmails: [],
};

let database: DatabaseHandle;
const servers: Array<() => Promise<void>> = [];
let browserUrl: string;
let oidcUrl: string;

before(async () => {
  database = await createTestDatabase();
  const listen = async (auth: BrowserAuthConfig | OidcAuthConfig) => {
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
    const provider = auth.mode === "browser" ? createBrowserAuth(auth) : await createOidcAuth(auth);
    const { httpServer } = await createApp(config, { requestLogging: false, auth: provider });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    servers.push(() => new Promise((resolve) => httpServer.close(() => resolve())));
    return `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  };
  browserUrl = await listen(browser);
  oidcUrl = await listen(oidc);
});

after(async () => {
  await Promise.all(servers.map((close) => close()));
  await database.close();
});

const me = (url: string, name: string, value: string) => fetch(`${url}/api/auth/me`, { headers: { cookie: `${name}=${value}` } });

test("a workspace cookie is good for the user it was written for, not for another with the same id", async () => {
  const user = await storage.getOrCreateUser("browser:here");
  const cookie = (username: string) =>
    sign(secret, { uid: user.id, key: userKey(secret, username), iat: Date.now(), exp: inThirtyDays() });
  assert.equal((await me(browserUrl, WORKSPACE_COOKIE, cookie("browser:here"))).status, 200);
  assert.equal((await me(browserUrl, WORKSPACE_COOKIE, cookie("browser:elsewhere"))).status, 401);
});

test("a workspace cookie from before it named its user is renewed, a new one without is refused", async () => {
  const user = await storage.getOrCreateUser("browser:earlier");
  const cookie = (iat: number) => sign(secret, { uid: user.id, iat, exp: inThirtyDays() });
  const earlier = await me(browserUrl, WORKSPACE_COOKIE, cookie(Date.UTC(2026, 11, 20)));
  assert.equal(earlier.status, 200);
  const renewed = (earlier.headers.get("set-cookie") ?? "").split(";")[0].split("=")[1];
  const payload = JSON.parse(Buffer.from(renewed.split(".")[0], "base64url").toString());
  assert.equal(payload.key, userKey(secret, "browser:earlier"));
  assert.equal((await me(browserUrl, WORKSPACE_COOKIE, cookie(Date.UTC(2027, 0, 2)))).status, 401);
});

test("a sign-in session is good for the user it was written for only", async () => {
  const user = await storage.getOrCreateUser("oidc:login.example.org:ada");
  const cookie = (key?: string) => sign(secret, { uid: user.id, key, exp: inThirtyDays() });
  assert.equal((await me(oidcUrl, "symlit_session", cookie(userKey(secret, user.username)))).status, 200);
  assert.equal((await me(oidcUrl, "symlit_session", cookie(userKey(secret, "oidc:login.example.org:bob")))).status, 401);
  assert.equal((await me(oidcUrl, "symlit_session", cookie())).status, 401);
});

test("a cookie that cannot be decoded counts as none", async () => {
  assert.equal((await me(browserUrl, WORKSPACE_COOKIE, "%")).status, 401);
});
