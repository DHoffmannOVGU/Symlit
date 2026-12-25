import type { RequestHandler } from "express";
import * as oidc from "openid-client";
import type { AuthProvider } from "./auth";
import type { OidcAuthConfig } from "./config";
import { log } from "./log";
import { readCookie, returnPath, setCookie, sign, userKey, verify } from "./session-cookie";
import { storage } from "./storage";

const SESSION_COOKIE = "symlit_session";
const LOGIN_COOKIE = "symlit_login";
const SESSION_DAYS = 30;
const LOGIN_MINUTES = 10;

export const SIGN_IN_PATH = "/auth/login";
export const CALLBACK_PATH = "/auth/callback";
export const SIGN_OUT_PATH = "/auth/logout";

/** Options for tests: talk to a local provider over plain HTTP. */
export interface OidcAuthOptions {
  allowInsecureRequests?: boolean;
}

// ---- who may sign in ------------------------------------------------------

/** `allowed` holds addresses ("ada@uni.de") and domains ("@uni.de"); empty allows all. */
export function emailAllowed(allowed: string[], email: string | undefined, verified: boolean): boolean {
  if (allowed.length === 0) return true;
  if (!email || !verified) return false;
  const address = email.toLowerCase();
  const domain = address.slice(address.lastIndexOf("@"));
  return allowed.includes(address) || allowed.includes(domain);
}

function displayNameOf(claims: oidc.IDToken): string | undefined {
  const text = (key: string) => {
    const value = claims[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const fullName = [text("first_name"), text("last_name")].filter(Boolean).join(" ");
  return (
    text("name") ??
    (fullName || undefined) ??
    text("preferred_username") ??
    text("username") ??
    text("email")
  )?.slice(0, 80);
}

/**
 * Sign-in through an OpenID Connect provider (authorization code flow with
 * PKCE). Each person signed in gets their own user and sees only their own
 * projects. Works with Replit's sign-in, Auth0, Keycloak, Google, Microsoft
 * Entra ID or a university's single sign-on.
 */
export async function createOidcAuth(
  config: OidcAuthConfig,
  options: OidcAuthOptions = {},
): Promise<AuthProvider> {
  const execute = options.allowInsecureRequests ? [oidc.allowInsecureRequests] : [];
  let discovered: Promise<oidc.Configuration> | undefined;
  // Discovered on first use, so the server starts even while the provider is unreachable.
  const provider = () => {
    discovered ??= oidc
      .discovery(new URL(config.issuer), config.clientId, config.clientSecret, undefined, { execute })
      .catch((error) => {
        discovered = undefined;
        throw error;
      });
    return discovered;
  };

  const secure = config.publicUrl.startsWith("https://");
  const redirectUri = `${config.publicUrl}${CALLBACK_PATH}`;
  const usernamePrefix = config.mode === "replit" ? "replit" : `oidc:${new URL(config.issuer).host}`;

  const signIn: RequestHandler = async (req, res, next) => {
    try {
      const configuration = await provider();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const url = oidc.buildAuthorizationUrl(configuration, {
        redirect_uri: redirectUri,
        scope: config.scopes,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
        state,
        nonce,
      });
      setCookie(
        res,
        LOGIN_COOKIE,
        sign(config.sessionSecret, {
          verifier,
          state,
          nonce,
          then: returnPath(req.query.then),
          exp: Date.now() + LOGIN_MINUTES * 60_000,
        }),
        { maxAgeSeconds: LOGIN_MINUTES * 60, path: "/auth", secure },
      );
      res.redirect(url.href);
    } catch (error) {
      next(error);
    }
  };

  const callback: RequestHandler = async (req, res) => {
    const login = verify<{ verifier: string; state: string; nonce: string; then?: string; exp: number }>(
      config.sessionSecret,
      readCookie(req, LOGIN_COOKIE),
    );
    setCookie(res, LOGIN_COOKIE, "", { maxAgeSeconds: 0, path: "/auth", secure });
    if (!login) {
      // Expired or opened in another browser: start again.
      return res.redirect(SIGN_IN_PATH);
    }
    let claims: oidc.IDToken | undefined;
    try {
      const configuration = await provider();
      const tokens = await oidc.authorizationCodeGrant(
        configuration,
        new URL(req.originalUrl, config.publicUrl),
        { pkceCodeVerifier: login.verifier, expectedState: login.state, expectedNonce: login.nonce },
      );
      claims = tokens.claims();
    } catch (error) {
      log(`sign-in failed: ${error instanceof Error ? error.message : String(error)}`, "auth");
    }
    if (!claims?.sub) {
      return res.status(401).type("html").send(page("Sign-in failed", "Please try again.", SIGN_IN_PATH));
    }
    const email = typeof claims.email === "string" ? claims.email : undefined;
    // Replit's sign-in does not send email_verified; its addresses are verified accounts.
    const verified = claims.email_verified === true || config.mode === "replit";
    if (!emailAllowed(config.allowedEmails, email, verified)) {
      return res
        .status(403)
        .type("html")
        .send(page("Not invited", `${email ?? "This account"} may not use this workspace.`, SIGN_OUT_PATH));
    }
    let user = await storage.getOrCreateUser(`${usernamePrefix}:${claims.sub}`);
    const displayName = displayNameOf(claims);
    if (displayName && displayName !== user.displayName) {
      user = await storage.updateUserDisplayName(user.id, displayName);
    }
    setCookie(
      res,
      SESSION_COOKIE,
      sign(config.sessionSecret, {
        uid: user.id,
        key: userKey(config.sessionSecret, user.username),
        exp: Date.now() + SESSION_DAYS * 86_400_000,
      }),
      { maxAgeSeconds: SESSION_DAYS * 86_400, path: "/", secure },
    );
    res.redirect(returnPath(login.then));
  };

  const signOut: RequestHandler = async (_req, res) => {
    setCookie(res, SESSION_COOKIE, "", { maxAgeSeconds: 0, path: "/", secure });
    let target = "/";
    try {
      const configuration = await provider();
      if (configuration.serverMetadata().end_session_endpoint) {
        target = oidc.buildEndSessionUrl(configuration, {
          client_id: config.clientId,
          post_logout_redirect_uri: config.publicUrl,
        }).href;
      }
    } catch {
      // The provider is unreachable: the local session is gone all the same.
    }
    res.redirect(target);
  };

  const attachUser: RequestHandler = async (req, _res, next) => {
    try {
      const session = verify<{ uid: number; key?: string; exp: number }>(
        config.sessionSecret,
        readCookie(req, SESSION_COOKIE),
      );
      const user = session ? await storage.getUserById(session.uid) : undefined;
      if (user && session?.key === userKey(config.sessionSecret, user.username)) {
        req.workspaceUser = user;
        req.workspaceRole = "admin";
      }
      next();
    } catch (error) {
      next(error);
    }
  };

  return {
    kind: config.mode,
    signInUrl: SIGN_IN_PATH,
    signOutUrl: SIGN_OUT_PATH,
    setup(app) {
      // Behind Replit's (or any) proxy the app is reached over HTTPS.
      app.set("trust proxy", 1);
      app.get(SIGN_IN_PATH, signIn);
      app.get(CALLBACK_PATH, callback);
      app.get(SIGN_OUT_PATH, signOut);
    },
    attachUser,
  };
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(title: string, message: string, link: string) {
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)} – Symlit</title>
<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">
<h1 style="font-size:1.25rem">${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
<p><a href="${escapeHtml(link)}">${link === SIGN_OUT_PATH ? "Sign in with another account" : "Sign in again"}</a></p></body>`;
}
