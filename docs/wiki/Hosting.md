# Hosting Symlit

Symlit runs as a local app for one person by default. The same code also runs as a hosted
web app for many people. `SYMLIT_AUTH` chooses how a request is tied to a person:

| `SYMLIT_AUTH` | Who uses it | Login |
| --- | --- | --- |
| `local` (default) | one person on their own machine | none |
| `browser` | anyone who opens the address | none: every browser gets its own workspace |
| `oidc` | people your sign-in provider knows | OpenID Connect (Auth0, Keycloak, Google, Microsoft Entra ID, a university's SSO) |
| `replit` | people with a Replit account | Replit's sign-in |

In every hosted mode the server stores everything in PostgreSQL, and each person sees only
their own projects.

## An account per browser (`browser`)

The first visit of a browser creates a workspace on the server and a signed cookie that ties
the browser to it. There is no sign-up and no password.

- The cookie lasts **30 days after the last visit**. Using the app renews it (at most once a
  day), so a workspace in use never expires.
- The cookie is the only key. A browser whose cookie was deleted or has lapsed starts a new,
  empty workspace. **Back up all** on the project list downloads every project; **Import** in
  another browser restores them. This is also how to move to another device.
- One address can create at most `SYMLIT_NEW_WORKSPACES_PER_HOUR` (default 20) new workspaces
  an hour, so a script cannot fill the database.
- A browser that blocks cookies is told so instead of getting a new workspace on every visit.

## Public share links

In a hosted edition, a project's settings (the gear on its card) have a **Public link**
switch. Turned on, it shows a link such as `https://symlit.example.org/s/6AR2y9…` that anyone
can open without a workspace or sign-in:

- The page shows the project's name, description, the metamodels it builds on and its
  diagrams with their numbers of elements and relationships.
- A click on a diagram opens it **view-only**, drawn as in the editor. A click on an element
  shows its values, and **Table** lists every element with its values, calculated ones
  included. The view follows the owner's changes.
- **Open a copy** copies the project, with its metamodels and patterns, into the visitor's own
  workspace (made on the way for a new browser, or after sign-in), where they can open and
  change it. The original is not changed.
- Nothing can be changed through a link. Turning the switch off ends the link at once;
  turning it on again gives a new one. Links cannot be guessed (128 random bits), and their
  pages ask search engines not to index them.

A card on the project list shows a link icon while its project is shared.

## Sign-in (`oidc`, `replit`)

The authorization code flow with PKCE. The session is a signed cookie (30 days). The first
sign-in creates the person's user; their name comes from the provider. Register
`<SYMLIT_PUBLIC_URL>/auth/callback` as the redirect URI and `<SYMLIT_PUBLIC_URL>` as the
address to return to after sign-out.

`SYMLIT_ALLOWED_EMAILS` limits who may use the workspace, for example
`@ovgu.de,guest@example.org`. Only verified addresses count.

`replit` uses Replit's issuer (`https://replit.com/oidc`) with the Repl's `REPL_ID` as client
ID and the first of `REPLIT_DOMAINS` as public address. Replit only supports its sign-in in apps
that its Agent set up, so `browser` or `oidc` is the safer choice.

## Settings

| Variable | Needed for | Purpose |
| --- | --- | --- |
| `SYMLIT_AUTH` | all | `local`, `browser`, `oidc` or `replit`. |
| `DATABASE_URL` | all hosted | PostgreSQL. Required in production; the embedded database is for one person. |
| `SYMLIT_SESSION_SECRET` | all hosted | Signs the cookies. At least 32 random characters, kept secret, and a different one for each database. Changing it ends every session (and, in `browser` mode, every browser's link to its workspace). |
| `HOST` / `PORT` | all hosted | `0.0.0.0` and the port the platform gives. |
| `SYMLIT_ALLOWED_HOSTS` | all hosted | The public host name(s). Replit's `REPLIT_DOMAINS` and `REPLIT_DEV_DOMAIN` and the host of `SYMLIT_PUBLIC_URL` are added on their own. |
| `SYMLIT_NEW_WORKSPACES_PER_HOUR` | `browser` | Default 20 per address. |
| `SYMLIT_AI_REQUESTS_PER_HOUR` | with `GEMINI_API_KEY` | Requests to the [AI assistant](AI-Assistant) one address may send per hour, default 20: everybody uses the server's key. |
| `SYMLIT_PUBLIC_URL` | `oidc` | The address people open, e.g. `https://symlit.example.org`. |
| `SYMLIT_OIDC_ISSUER` | `oidc` | The provider's issuer URL. |
| `SYMLIT_OIDC_CLIENT_ID` / `SYMLIT_OIDC_CLIENT_SECRET` | `oidc` | The client registered for Symlit. Leave the secret empty for a public (PKCE-only) client. |
| `SYMLIT_OIDC_SCOPES` | `oidc` | Default `openid email profile`. |
| `SYMLIT_ALLOWED_EMAILS` | `oidc`, `replit` | Addresses and `@domains` that may sign in; empty allows all. |
| `SYMLIT_SOURCE_URL` | all | The "Source code" link; see below. |

The limits per address need exactly one proxy in front of the server (as on Replit), which says who
is calling. They are counted by each running server on its own.

The demo project is not created when hosting: it would belong to nobody.

## Deploy on Replit

The repository contains a `.replit` file (Node.js 20, PostgreSQL, Autoscale deployment,
`SYMLIT_AUTH=browser`).

1. Import the repository into Replit (**Create App → Import from GitHub**).
2. Add a **Database** (PostgreSQL). Replit sets `DATABASE_URL`.
3. In **Secrets**, add `SYMLIT_SESSION_SECRET` with a long random text, e.g. the output of
   `openssl rand -base64 48`.
4. **Run** starts the development server inside the workspace.
5. **Deploy → Autoscale**. The build runs `npm ci && npm run build`, the app runs `npm start`,
   and migrations run on startup. If the deployment has a database of its own,
   give it a secret of its own too.

Autoscale stops the app when nobody uses it and starts it again on the next visit (a few
seconds), like a sleeping Streamlit app. Workspaces are kept in PostgreSQL meanwhile.

## Source code (AGPL-3.0)

Symlit is licensed under the GNU Affero General Public License 3.0. Section 13 asks whoever
runs a **modified** Symlit for others over a network to offer those users its source code. The
project list shows a "Source code" link, `SYMLIT_SOURCE_URL`, which defaults to
https://github.com/DHoffmannOVGU/Symlit. If you change the code, point it at your changed
source.

## A sign-in of your own

A deployment can also replace `server/auth-provider.ts` and return its own `AuthProvider`
(defined in `server/auth.ts`). See [Development](Development#hosting-with-your-own-sign-in).
