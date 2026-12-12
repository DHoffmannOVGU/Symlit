# Contributing to Symlit

## Setup

```bash
npm ci
npm run dev        # http://localhost:5000, embedded database in ./data
```

Delete `./data` to start over with an empty workspace.

## Before you open a pull request

```bash
npm run check      # types
npm run lint       # ESLint
npm test           # unit, database and API tests (in-memory PGlite)
npm run test:e2e   # browser tests; run `npx playwright install chromium` once first
```

The browser tests build the app and run against that build, as CI and users do (a page load is about 20
requests instead of about 280 from the dev server). `E2E_DEV_SERVER=1 npm run test:e2e` uses the dev server
instead. They ask for reduced motion, which the app honours, so clicks do not wait for panels to slide in.

CI also runs the database and API tests against PostgreSQL 16, builds the app, and checks that
migrations match the schema. To run the PostgreSQL tests locally:

```bash
docker compose up -d db
npm run test:postgres
```

## Guidelines

- **API changes** start in `shared/routes.ts` (the contract), then the handler in `server/routes/`,
  then the client hook. Add a test in `server/app.test.ts`.
- **Schema changes:** edit `shared/schema.ts`, then run `npm run db:generate` and commit the new file in
  `migrations/`. Never edit a migration that has already been merged.
- **Business logic** goes into `server/services/*`, not `server/storage.ts` or route handlers.
- **Tests:** new behaviour comes with tests at the lowest level that can show it works. Use
  `withTestDatabase()` from `server/testing/test-db.ts` for anything that touches the database.
  Do not skip or weaken a failing test to get CI green; fix the cause.
- **Browser tests** that mock `/api/**` must call `mockLocalSession(page)` after registering their
  routes (see `e2e/support/local-session.ts`).
- Keep pull requests focused: one feature or fix per PR.

## License

By contributing you agree that your contributions are licensed under the
[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).
