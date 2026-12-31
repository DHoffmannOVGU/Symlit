# Development

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload (API and client on one port) |
| `npm run check` | TypeScript type check |
| `npm run lint` | ESLint |
| `npm test` | Unit, database and API tests against an in-memory PGlite |
| `npm run test:postgres` | The same tests against a real PostgreSQL (`TEST_DATABASE_URL`, default: the Compose database) |
| `npm run test:e2e` | Playwright browser tests (run `npx playwright install chromium` once first) |
| `npm run guides` | Write the guided tutorial pages of this wiki and take their pictures |
| `npm run guides:video` | Film the tutorials that have a video |
| `npm run db:generate` | Create a migration after changing `shared/schema.ts` |

## Code layout

```
client/   React single-page app (Vite)
server/   Express API, database access, startup
shared/   Database schema, API contract and domain logic used by both sides
```

- **Client:** React 18, Vite, wouter, TanStack Query, Tailwind CSS with shadcn/ui, `@xyflow/react`
  for the canvas, Zustand for the editor state.
- **Server:** Express 4, Drizzle ORM, PostgreSQL (`pg`) or embedded PGlite.
- **Shared:** Zod schemas. `shared/routes.ts` is the single source of truth for every API endpoint.

## Further reading (in the repository)

- [Architecture](https://github.com/DHoffmannOVGU/Symlit/blob/main/docs/ARCHITECTURE.md)
- [Contributing](https://github.com/DHoffmannOVGU/Symlit/blob/main/CONTRIBUTING.md)
- [Backlog](https://github.com/DHoffmannOVGU/Symlit/blob/main/docs/BACKLOG.md)
- [Decision records](https://github.com/DHoffmannOVGU/Symlit/tree/main/docs/decisions)
- [Changelog](https://github.com/DHoffmannOVGU/Symlit/blob/main/CHANGELOG.md)

## Editing this wiki

The wiki pages are kept in the repository under `docs/wiki/`. A change that reaches `main` is
published from there by the *Publish wiki* workflow, which runs `script/publish-wiki.sh`. Change
them in the repository so that they are reviewed with the code; edits made directly in the wiki
are overwritten by the next publish.

## Guided tutorials

The pages named `Tutorial-…` are not written by hand. Each comes from a guide in `e2e/guides/`: a browser
test that holds the text of every step next to the code that carries it out. It runs with the other
browser tests, so a tutorial that no longer matches the app fails CI:

- when a step stops working or gives another result;
- when a word in **bold** (a button, a field) is not on screen during its step;
- when the page in `docs/wiki/` is not the one the guide writes.

`npm run guides` writes the pages and takes their pictures again. Run it after changing a guide, and after
changing how the app looks: pictures are not compared, so nothing else says that they are out of date.

`npm run guides:video` films the guides that name a `video` length: the app with a visible pointer, and the text
of each step below. It needs `ffmpeg` and takes some minutes. The film goes to `docs/wiki/videos/` and is linked from
the page by a picture, because GitHub plays only videos uploaded by hand inside a page. Each new version adds about
3 MB to the repository for good, so film again when the steps change, not for every change of looks.

Each guide leads through one scenario from [`scenarios/`](https://github.com/DHoffmannOVGU/Symlit/tree/main/scenarios),
which says who wants what and how to tell that they got it, without saying how.

## Hosting with your own sign-in

Symlit already comes with an account per browser and with OpenID Connect sign-in; see
[Hosting](Hosting). For a sign-in of your own, replace only `server/auth-provider.ts`. It returns an `AuthProvider` (defined in `server/auth.ts`):

- `setup(app)` mounts session middleware and your login, callback and logout routes.
- `attachUser` sets `req.workspaceUser` (create users with `storage.getOrCreateUser`) and
  `req.workspaceRole`; signed-out API requests then get `401` with your `signInUrl`, and the
  client redirects there.
- `signOutUrl` shows a sign-out link in the sidebar.

Projects already belong to their user, so each account only sees its own work. Use
PostgreSQL (`DATABASE_URL`) when hosting, and set `HOST=0.0.0.0` and `SYMLIT_ALLOWED_HOSTS`.
Changes to how Symlit is hosted belong in this repository (AGPL-3.0), not in a private copy.
