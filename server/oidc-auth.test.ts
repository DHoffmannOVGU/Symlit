import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as signData } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import type { AppConfig, OidcAuthConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { CALLBACK_PATH, createOidcAuth, emailAllowed, SIGN_IN_PATH, SIGN_OUT_PATH } from "./oidc-auth";
import { createTestDatabase } from "./testing/test-db";

// A small OpenID Connect provider: discovery, keys, token endpoint.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const clientId = "symlit-test";
let issuer = "";
/** What the next token request answers with, keyed by the authorization code. */
const grants = new Map<string, { challenge: string; nonce: string; claims: Record<string, unknown> }>();

function idToken(claims: Record<string, unknown>) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input = `${encode({ alg: "RS256", kid: "k1", typ: "JWT" })}.${encode({
    iss: issuer,
    aud: clientId,
    iat: now,
    exp: now + 300,
    ...claims,
  })}`;
  return `${input}.${signData("sha256", Buffer.from(input), privateKey).toString("base64url")}`;
}

const providerServer: Server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", issuer);
  const json = (status: number, body: object) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/.well-known/openid-configuration") {
    return json(200, {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
      end_session_endpoint: `${issuer}/logout`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  }
  if (url.pathname === "/jwks") return json(200, { keys: [jwk] });
  if (url.pathname === "/token" && req.method === "POST") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const form = new URLSearchParams(body);
      const grant = grants.get(form.get("code") ?? "");
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (!grant || grant.challenge !== challenge) return json(400, { error: "invalid_grant" });
      json(200, {
        access_token: "at",
        token_type: "Bearer",
        expires_in: 300,
        id_token: idToken({ nonce: grant.nonce, ...grant.claims }),
      });
    });
    return;
  }
  json(404, { error: "not_found" });
});

let database: DatabaseHandle;
let baseUrl = "";
let closeServer: () => Promise<void>;

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

before(async () => {
  await new Promise<void>((resolve) => providerServer.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(providerServer.address() as AddressInfo).port}`;
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const auth: OidcAuthConfig = {
    mode: "oidc",
    issuer,
    clientId,
    scopes: "openid email profile",
    publicUrl: baseUrl,
    sessionSecret: "x".repeat(40),
    allowedEmails: ["@uni.example"],
  };
  const config: AppConfig = {
    env: "test",
    port,
    host: "127.0.0.1",
    database: { driver: "pglite", dataDir: null },
    seedDemo: false,
    localUserName: "Test Engineer",
    allowedHosts: [],
    features: { ai: false },
    auth,
  };
  database = await createTestDatabase();
  const provider = await createOidcAuth(auth, { allowInsecureRequests: true });
  const { httpServer } = await createApp(config, { requestLogging: false, auth: provider });
  await new Promise<void>((resolve) => httpServer.listen(port, "127.0.0.1", resolve));
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await new Promise((resolve) => providerServer.close(resolve));
  await database.close();
});

/** Goes through sign-in as the given person and returns the response of the callback. */
async function signIn(claims: Record<string, unknown>) {
  const start = await fetch(`${baseUrl}${SIGN_IN_PATH}`, { redirect: "manual" });
  assert.equal(start.status, 302);
  const authorize = new URL(start.headers.get("location") ?? "");
  assert.equal(authorize.origin + authorize.pathname, `${issuer}/authorize`);
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authorize.searchParams.get("redirect_uri"), `${baseUrl}${CALLBACK_PATH}`);
  const loginCookie = (start.headers.get("set-cookie") ?? "").split(";")[0];
  const code = `code-${grants.size}`;
  grants.set(code, {
    challenge: authorize.searchParams.get("code_challenge") ?? "",
    nonce: authorize.searchParams.get("nonce") ?? "",
    claims,
  });
  const state = authorize.searchParams.get("state") ?? "";
  return fetch(`${baseUrl}${CALLBACK_PATH}?code=${code}&state=${state}`, {
    headers: { cookie: loginCookie },
    redirect: "manual",
  });
}

const sessionOf = (response: Response) =>
  (response.headers.getSetCookie().find((c) => c.startsWith("symlit_session=")) ?? "").split(";")[0];

test("signed-out requests are sent to sign in", async () => {
  const response = await fetch(`${baseUrl}/api/auth/me`);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).signInUrl, SIGN_IN_PATH);
});

test("signing in creates the person's user with their name and a session", async () => {
  const callback = await signIn({ sub: "ada", email: "ada@uni.example", email_verified: true, name: "Ada L." });
  assert.equal(callback.status, 302, await callback.clone().text());
  assert.equal(callback.headers.get("location"), "/");
  const cookie = sessionOf(callback);
  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie } });
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.user.displayName, "Ada L.");
  assert.equal(body.authKind, "oidc");
  assert.equal(body.signOutUrl, SIGN_OUT_PATH);

  // Signing in again finds the same user.
  const again = await signIn({ sub: "ada", email: "ada@uni.example", email_verified: true, name: "Ada L." });
  const meAgain = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie: sessionOf(again) } })).json();
  assert.equal(meAgain.user.id, body.user.id);
});

test("a person outside SYMLIT_ALLOWED_EMAILS is turned away", async () => {
  const callback = await signIn({ sub: "eve", email: "eve@elsewhere.example", email_verified: true });
  assert.equal(callback.status, 403);
  assert.equal(sessionOf(callback), "");
  const unverified = await signIn({ sub: "mallory", email: "mallory@uni.example", email_verified: false });
  assert.equal(unverified.status, 403);
});

test("a callback without the browser's login cookie starts sign-in again", async () => {
  const response = await fetch(`${baseUrl}${CALLBACK_PATH}?code=x&state=y`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), SIGN_IN_PATH);
});

test("signing out removes the session and ends it at the provider", async () => {
  const response = await fetch(`${baseUrl}${SIGN_OUT_PATH}`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.ok(response.headers.get("location")?.startsWith(`${issuer}/logout`));
  assert.match(response.headers.get("set-cookie") ?? "", /symlit_session=; .*Max-Age=0/);
});

test("allowed e-mails: addresses and domains, verified only", () => {
  assert.equal(emailAllowed([], undefined, false), true);
  assert.equal(emailAllowed(["@uni.example"], "Ada@Uni.Example", true), true);
  assert.equal(emailAllowed(["ada@uni.example"], "bob@uni.example", true), false);
  assert.equal(emailAllowed(["@uni.example"], "ada@uni.example", false), false);
});
