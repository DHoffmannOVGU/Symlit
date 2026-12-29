import { DEFAULT_LOCAL_USER_NAME } from "@shared/authorization";
import path from "node:path";
import { z } from "zod";

const booleanFlag = (defaultValue: boolean) =>
  z
    .enum(["true", "false", "1", "0", "yes", "no", ""])
    .optional()
    .transform((value) =>
      value === undefined || value === ""
        ? defaultValue
        : ["true", "1", "yes"].includes(value),
    );

const optionalUrl = z.string().url().optional().or(z.literal("").transform(() => undefined));

/** Where the source code of this version is offered (AGPL-3.0 section 13). */
export const DEFAULT_SOURCE_URL = "https://github.com/DHoffmannOVGU/Symlit";

/** Requests to the AI assistant from one address, in a hosted edition: they use its key. */
export const DEFAULT_AI_REQUESTS_PER_HOUR = 20;

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  // Local edition: listen on loopback only unless explicitly opened up
  // (for example inside a container, where HOST=0.0.0.0 is set).
  HOST: z.string().min(1).default("127.0.0.1"),
  DATABASE_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  SYMLIT_DATA_DIR: z.string().min(1).default("./data"),
  SYMLIT_SEED_DEMO: booleanFlag(true),
  SYMLIT_USER_NAME: z.string().trim().min(1).max(80).default(DEFAULT_LOCAL_USER_NAME),
  SYMLIT_ALLOWED_HOSTS: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().optional(),
  // "local": the single-user edition. Hosted editions: "browser" gives every browser its
  // own workspace without a login; "oidc" signs people in through OpenID Connect;
  // "replit" is OpenID Connect with the settings Replit provides.
  SYMLIT_AUTH: z.enum(["local", "browser", "oidc", "replit"]).default("local"),
  SYMLIT_PUBLIC_URL: optionalUrl,
  SYMLIT_SESSION_SECRET: z.string().optional(),
  SYMLIT_OIDC_ISSUER: optionalUrl,
  SYMLIT_OIDC_CLIENT_ID: z.string().optional(),
  SYMLIT_OIDC_CLIENT_SECRET: z.string().optional(),
  SYMLIT_OIDC_SCOPES: z.string().optional(),
  SYMLIT_ALLOWED_EMAILS: z.string().optional(),
  SYMLIT_NEW_WORKSPACES_PER_HOUR: z.coerce.number().int().min(1).default(20),
  SYMLIT_AI_REQUESTS_PER_HOUR: z.coerce.number().int().min(1).default(DEFAULT_AI_REQUESTS_PER_HOUR),
  SYMLIT_SOURCE_URL: optionalUrl,
  // Set by Replit.
  REPL_ID: z.string().optional(),
  REPLIT_DOMAINS: z.string().optional(),
  REPLIT_DEV_DOMAIN: z.string().optional(),
});

export type DatabaseConfig =
  | { driver: "postgres"; url: string }
  | { driver: "pglite"; dataDir: string | null };

/** Sign-in through an OpenID Connect provider (the hosted edition). */
export interface OidcAuthConfig {
  mode: "oidc" | "replit";
  issuer: string;
  clientId: string;
  /** Unset for public clients (PKCE only), as with Replit. */
  clientSecret?: string;
  scopes: string;
  /** The address users open, e.g. https://symlit.example.org (no trailing slash). */
  publicUrl: string;
  /** Signs the session cookie; at least 32 characters. */
  sessionSecret: string;
  /**
   * Who may sign in: e-mail addresses and "@domain" entries. Empty lets everyone
   * the provider signs in use the workspace.
   */
  allowedEmails: string[];
}

/** Every browser gets its own workspace, kept by a signed cookie; no login. */
export interface BrowserAuthConfig {
  mode: "browser";
  sessionSecret: string;
  /** New workspaces one address may create per hour. */
  newWorkspacesPerHour: number;
}

export type AuthConfig = { mode: "local" } | BrowserAuthConfig | OidcAuthConfig;

export interface AppConfig {
  env: "development" | "production" | "test";
  port: number;
  host: string;
  database: DatabaseConfig;
  seedDemo: boolean;
  localUserName: string;
  /** Host names (besides localhost and IP addresses) the app may be reached under. */
  allowedHosts: string[];
  features: {
    ai: boolean;
  };
  /** Requests to the AI assistant one address may send per hour (hosted editions only). */
  aiRequestsPerHour?: number;
  /** Left out (local edition, tests) it is `{ mode: "local" }`. */
  auth?: AuthConfig;
  /** Shown in the app as "Source code" (AGPL-3.0 section 13). */
  sourceUrl?: string;
}

export function isHosted(config: AppConfig): boolean {
  return (config.auth?.mode ?? "local") !== "local";
}

const splitList = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

function loadAuthConfig(values: z.infer<typeof envSchema>): AuthConfig {
  if (values.SYMLIT_AUTH === "local") return { mode: "local" };
  const sessionSecret = values.SYMLIT_SESSION_SECRET ?? "";
  const secretProblem = "SYMLIT_SESSION_SECRET: required, at least 32 characters (keep it secret)";
  const fail = (problems: string[]) =>
    new Error(`Invalid Symlit configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  if (values.SYMLIT_AUTH === "browser") {
    if (sessionSecret.length < 32) throw fail([secretProblem]);
    return {
      mode: "browser",
      sessionSecret,
      newWorkspacesPerHour: values.SYMLIT_NEW_WORKSPACES_PER_HOUR,
    };
  }
  const problems: string[] = [];
  const replit = values.SYMLIT_AUTH === "replit";
  const issuer = values.SYMLIT_OIDC_ISSUER ?? (replit ? "https://replit.com/oidc" : undefined);
  const clientId = values.SYMLIT_OIDC_CLIENT_ID?.trim() || (replit ? values.REPL_ID?.trim() : undefined);
  const replitDomain = splitList(values.REPLIT_DOMAINS)[0];
  const publicUrl =
    values.SYMLIT_PUBLIC_URL ?? (replit && replitDomain ? `https://${replitDomain}` : undefined);
  if (!issuer) problems.push("SYMLIT_OIDC_ISSUER: the sign-in provider's issuer URL is required");
  if (!clientId)
    problems.push(
      replit
        ? "REPL_ID: not set; run on Replit or set SYMLIT_OIDC_CLIENT_ID"
        : "SYMLIT_OIDC_CLIENT_ID: required",
    );
  if (!publicUrl) problems.push("SYMLIT_PUBLIC_URL: the address users open is required for sign-in");
  if (sessionSecret.length < 32) problems.push(secretProblem);
  if (problems.length > 0) throw fail(problems);
  return {
    mode: values.SYMLIT_AUTH,
    issuer: issuer!,
    clientId: clientId!,
    clientSecret: values.SYMLIT_OIDC_CLIENT_SECRET?.trim() || undefined,
    scopes: values.SYMLIT_OIDC_SCOPES?.trim() || "openid email profile",
    publicUrl: publicUrl!.replace(/\/+$/, ""),
    sessionSecret,
    allowedEmails: splitList(values.SYMLIT_ALLOWED_EMAILS).map((entry) => entry.toLowerCase()),
  };
}

/**
 * Parses process environment into a typed, validated configuration.
 * The local edition needs no environment variables at all: without
 * DATABASE_URL it falls back to an embedded PGlite database in
 * SYMLIT_DATA_DIR.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid Symlit configuration:\n${details}`);
  }
  const values = parsed.data;
  const auth = loadAuthConfig(values);
  if (auth.mode !== "local" && !values.DATABASE_URL && values.NODE_ENV === "production") {
    throw new Error(
      "Invalid Symlit configuration:\n  - DATABASE_URL: the hosted edition needs PostgreSQL; the embedded database is for one person on one machine",
    );
  }
  const hostOf = (url: string | undefined) => (url ? new URL(url).hostname : undefined);
  return {
    env: values.NODE_ENV,
    port: values.PORT,
    host: values.HOST,
    database: values.DATABASE_URL
      ? { driver: "postgres", url: values.DATABASE_URL }
      : {
          driver: "pglite",
          // ":memory:" keeps everything in RAM (used by end-to-end tests).
          dataDir:
            values.SYMLIT_DATA_DIR === ":memory:"
              ? null
              : path.resolve(values.SYMLIT_DATA_DIR, "pg"),
        },
    // A demo seeded at startup would belong to nobody when people sign in.
    seedDemo: auth.mode === "local" ? values.SYMLIT_SEED_DEMO : false,
    localUserName: values.SYMLIT_USER_NAME,
    allowedHosts: [
      ...splitList(values.SYMLIT_ALLOWED_HOSTS),
      // Replit serves the app under these names (deployment and workspace preview).
      ...splitList(values.REPLIT_DOMAINS),
      ...splitList(values.REPLIT_DEV_DOMAIN),
      ...("publicUrl" in auth ? [hostOf(auth.publicUrl)!] : []),
    ].filter((host, index, all) => all.indexOf(host) === index),
    features: {
      ai: Boolean(values.GEMINI_API_KEY?.trim()),
    },
    aiRequestsPerHour: values.SYMLIT_AI_REQUESTS_PER_HOUR,
    auth,
    sourceUrl: values.SYMLIT_SOURCE_URL ?? DEFAULT_SOURCE_URL,
  };
}
