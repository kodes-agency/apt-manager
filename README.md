# apt-manager

A private guest app for short-term-rental apartments in Bulgaria. Each booking gets a secret link. Behind it the guest
registers the party (an ID scan reads the machine-readable zone in the browser), gets a door code for the stay, reads
the welcome guide and can report a problem. The owner has an admin area for stays, door codes, guides, problem reports
and alerts. Beds24 stays the hub for bookings, prices and messages; this app reads from it and writes back the guest
links.

It is a single always-on web app on [Railway](https://railway.com) with a Postgres database, and it is built to be
kept simple enough for one person to run.

## Stack

- [TanStack Start](https://tanstack.com/start) (React 19, Vite, Nitro) in TypeScript
- Postgres with [Drizzle ORM](https://orm.drizzle.team); SQL migrations are committed in `drizzle/`
- [Better Auth](https://www.better-auth.com) for the owner's sign-in (password, authenticator app, passkey)
- Vitest for unit, database and end-to-end tests; Playwright for the browser tests; axe for accessibility
- pnpm, Node 24 (`.node-version`)

## Set up

You need Node 24, pnpm (the version is pinned in `package.json`; `corepack enable` picks it up) and a local Postgres.

```sh
pnpm install
createdb apt_manager
cp .env.example .env.local   # then fill in DATABASE_URL and the secrets
pnpm db:migrate              # applies drizzle/*.sql
OWNER_EMAIL=you@example.com pnpm owner:create   # once: creates the owner account, writes the sign-in details to .secrets/
pnpm seed:dev                # optional: a stay with a working guest link; prints the link
pnpm dev                     # http://localhost:3000
```

Every integration (Beds24, SwitchBot door codes, Telegram and email alerts, the monitor ping) is optional locally: with
no variables set it is simply left out and its step is skipped and logged. `.env.example` explains each variable.
`pnpm seed:dev` and the tests never touch a real service, and `pnpm seed:dev` refuses to run unless the database is on
this machine.

## Commands

| Command                               | What it does                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                            | Vite dev server on port 3000                                                                           |
| `pnpm build` / `pnpm start`           | Production build into `.output/` and run it                                                            |
| `pnpm typecheck`                      | TypeScript for the app and for the service worker (`public/sw.js`)                                     |
| `pnpm lint` / `pnpm lint:deps`        | ESLint (fails on any warning), and the import rules between layers (`docs/architecture.md`, section 6) |
| `pnpm check` / `pnpm format`          | Check or fix formatting (Prettier, then ESLint --fix)                                                  |
| `pnpm db:generate`                    | Write a migration after a schema change (never edit one that exists)                                   |
| `pnpm db:migrate`                     | Apply migrations to `DATABASE_URL`; Railway runs it before each deploy                                 |
| `pnpm owner:create` / `pnpm seed:dev` | Create the owner account (set `OWNER_EMAIL`) / seed a local stay and print its guest link              |

## Testing

| Command              | What it runs                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm test`          | Unit tests (`src/**/*.test.ts`), fast, no database                                              |
| `pnpm test:coverage` | The same with coverage and a threshold                                                          |
| `pnpm test:db`       | Tests against a real local Postgres (`*.db.test.ts`); each run makes and drops its own database |
| `pnpm test:e2e`      | Builds, then runs the browser and HTTP end-to-end tests against the production build            |

The database and end-to-end tests need a Postgres server: they use `TEST_DATABASE_ADMIN_URL`, which defaults to the
local server as your own user. The end-to-end tests need browsers once: `pnpm exec playwright install chromium webkit`.
A failed end-to-end test leaves a screenshot and a trace in `test-results/e2e-failures/` (open a trace with
`pnpm exec playwright show-trace <file>`).

CI (`.github/workflows/ci.yml`) runs the checks, a migration drift check, the database tests and the end-to-end tests on
every pull request and push to `master`.

## Where things are

- `src/modules/` has one folder per area (stays, access, check-in, guides, ...), each with its own tables and a public
  `index.ts`; `src/flows/` holds the use cases that combine them; `src/integrations/` talks to the outside world;
  `src/server/` and `src/routes/` are the server functions and pages.
- `drizzle/` has the committed SQL migrations. `scripts/` has the owner, seed and migration scripts.
- `public/sw.js` is the hand-written service worker that keeps a guest's pages available offline.

## Documentation

Everything about what the app does and why is in [`docs/`](docs/README.md):

- [`docs/product-spec.md`](docs/product-spec.md): what version 1 does and what it does not
- [`docs/architecture.md`](docs/architecture.md): layers, import rules, main flows, environments, security, testing
- [`docs/data-model.md`](docs/data-model.md): tables, states and retention
- [`docs/decisions.md`](docs/decisions.md): every decision with its reason
- [`docs/roadmap.md`](docs/roadmap.md): phases and open questions
- [`docs/runbook.md`](docs/runbook.md): what the owner does when something goes wrong
- [`docs/adr/`](docs/adr/README.md): decisions for growing into a multi-host product (none built yet)
- [`CLAUDE.md`](CLAUDE.md): short rules for AI agents and new contributors
