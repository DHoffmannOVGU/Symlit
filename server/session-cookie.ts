import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";

// ---- signed cookies -------------------------------------------------------
// The session is a signed cookie holding the user id and an expiry, so no
// session table is needed. Signing out removes it; changing
// SYMLIT_SESSION_SECRET signs everyone out.

export function sign(secret: string, payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verify<T extends { exp: number }>(secret: string, value: string | undefined): T | null {
  if (!value) return null;
  const [body, mac] = value.split(".");
  if (!body || !mac) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    return typeof payload.exp === "number" && payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Names the user a cookie was written for, beside the id. Checked when the
 * cookie is read.
 */
export function userKey(secret: string, username: string): string {
  return createHmac("sha256", secret).update(`user:${username}`).digest("base64url");
}

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined; // not a cookie of ours
      }
    }
  }
  return undefined;
}

export function setCookie(
  res: Response,
  name: string,
  value: string,
  options: { maxAgeSeconds: number; path: string; secure: boolean },
) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAgeSeconds}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (options.secure) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}


/** Where to go after sign-in or a new workspace: only a path of this app. */
export function returnPath(then: unknown): string {
  return typeof then === "string" && /^\/(?![/\\])[\w\-./?=&%]*$/.test(then) ? then : "/";
}
