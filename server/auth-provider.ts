import { createLocalAuth, type AuthProvider } from "./auth";
import { createBrowserAuth } from "./browser-auth";
import type { AppConfig } from "./config";
import { createOidcAuth } from "./oidc-auth";

/**
 * Chooses how requests are tied to a user (SYMLIT_AUTH):
 *
 * - "local" (default): single-user, no login.
 * - "browser": hosted; every browser gets its own workspace on the server.
 * - "oidc" / "replit": hosted; people sign in through OpenID Connect.
 *
 * A deployment with a sign-in of its own can still replace this file and
 * return its own `AuthProvider` (see `server/auth.ts`).
 */
export function createAuthProvider(config: AppConfig): AuthProvider | Promise<AuthProvider> {
  const auth = config.auth ?? { mode: "local" };
  switch (auth.mode) {
    case "browser":
      return createBrowserAuth(auth);
    case "oidc":
    case "replit":
      return createOidcAuth(auth);
    default:
      return createLocalAuth(config.localUserName);
  }
}
