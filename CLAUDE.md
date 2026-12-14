# apt-manager: rules for agents and new contributors

A personal guest app for two short-term-rental apartments in Bulgaria. A guest opens a secret link, checks in (with an
ID scan that runs in the browser), gets a door code and a guide; the owner has an admin area and alerts. Beds24 is the
hub for bookings. Guest identity data is kept only because the law's registration needs it, encrypted, and the app
collects no email or phone. **None of it, and no name, phone, email or address, goes into logs, alerts, audit rows, errors,
tests or docs.** Stack: TanStack Start on Node 24, Postgres with Drizzle, Better Auth, deployed on Railway.
Everything is explained in `docs/architecture.md` (read sections 4, 6 and 7 first); decisions are in `docs/decisions.md`, future-product decisions in `docs/adr/`.

## Layers and their rules

`routes/` (pages) -> `server/` (server functions) -> `flows/` (use cases) -> `modules/*` -> `platform/`, `shared/`.
`integrations/` implement module ports and sit beside flows. `pnpm lint:deps` enforces this (`.dependency-cruiser.cjs`,
every rule has its reason in a comment); do not weaken a rule to make an import work, move the code.

- A **module** owns one area: its tables (`schema.ts`), pure rules (`model/`), queries (`repo.ts`) and ports.
- **Pages** take rules and types from a module's `index.ts` and data from server functions; never from `flows/`, `platform/`
  or `integrations/`.
- **Flows** get everything as arguments: a flow is a function of `(input, deps)` with a narrow `XDeps` interface, and the edge
  (a server `-work` file, a job, the webhook) builds the deps from `AppServices`. Only the edges call `getServices()` (server
  function files, the webhook, auth and health routes, the Nitro plugin). Env is read in `platform/env.ts` and the few files
  that build things from it. A flow owns the transaction and writes the audit row inside it. Only a module's server
  files (`schema.ts`, `repo.ts`), `platform/db` and the few files named in `.dependency-cruiser.cjs` import `drizzle-orm`
  (the rule covers all of `src/`; `scripts/` build their own client).
- **Integrations** are reached only through their `index.ts`, return a `Result`, never throw across the seam.
- Rules are pure functions with the time passed in. `new Date()` belongs at the edges.

## The two module doors

Each module has `index.ts` (pure: types, code lists, rules, ports; safe in the browser) and `index.server.ts` (repo
queries, anything that touches the database). Nothing else of a module may be imported from outside. Status and kind lists
live once in `model/code-lists.ts`. Settings has both doors too (`index.ts`: keys, defaults, schemas; `index.server.ts`: reads
and writes). The registration and guest-links doors use `node:crypto`, so they are for server code and tests, not pages.

## File conventions

- `src/server/<area>/<x>.ts` holds the `createServerFn` wrappers; `<x>-work.ts` holds the body as plain functions taking
  `AppServices`, so DB tests call it without HTTP.
- `src/flows/<x>-support.ts` holds what several flows share. `*.test-support.ts` is for tests only.
- A sentence or a constant that a page and the server both need lives in `src/shared/`, because a page may not import server
  code: `DOOR_CODES_PAUSED` (the pause wording) in `src/shared/door-codes-paused.ts`, `SOFIA_TIME_ZONE` in
  `src/shared/sofia-time.ts` (SQL takes the zone from it).
- Files under 800 lines (200-400 typical); functions aim for under 50 lines, and none passes 80 code lines (a React
  component: 150; blank and comment lines not counted). Split a long one when you write it. No deep nesting, no
  `console.log` (use `platform/log`), immutable updates. Comments say why, in plain English.

## How to add things

- **A flow:** a file in `src/flows/`, a function of `(input, deps)` returning a `Result`, with a narrow `XDeps` interface for what it
  uses; one transaction with its audit row, a `*.db.test.ts` with fakes. The edge builds the deps from `AppServices`: wire
  it from a server `-work` file or a job, never from a module.
- **A port and its adapter:** the interface in the module that uses it (`provider.ts`, `notifier.ts` ...); the adapter in
  `src/integrations/<vendor>/` with an `index.ts` factory; a fake in `src/integrations/fakes/`; add the port to the contract
  suites in `test/contracts/` so the fake and the real adapter are held to the same cases; build it in `src/container.ts`.
- **A migration:** change `schema.ts`, run `pnpm db:generate`, commit the SQL. Never edit an existing migration. Expand, then
  contract: add the new thing first; a migration that drops anything, renames, sets NOT NULL, changes a column type, drops a
  default, adds a CHECK without `NOT VALID`, adds a NOT NULL column without a default, adds a column with an inline
  `REFERENCES`, `UNIQUE`, `PRIMARY KEY` or `CHECK`, alters a type, adds a foreign key without `NOT VALID`, adds a `UNIQUE` or
  `PRIMARY KEY` constraint, makes any other `ALTER TABLE` change, or creates an index on an existing table needs
  `-- contract-step: <reason>` (CI checks and fails closed on forms it does not know; a re-created code-list CHECK that only
  adds values says so in that line; `ALTER TABLE` and indexes on a table created in the same migration are exempt).
  `CONCURRENTLY` cannot run: drizzle runs every pending migration in one transaction, so CI refuses it. A new CHECK on a
  table with rows is `NOT VALID`, and `scripts/check-constraints.sql` must be run on production and staging before the deploy.
- **A server function:** in `src/server/admin/` with `.middleware([adminAuth])`, or `src/server/guest/` opening the guest
  link first (`openLinkForRequest`). Anywhere else it must be in `PUBLIC_SERVER_FNS` (`test/support/server-fn-scan.ts`) with a
  reason; a plain-HTTP route goes in `HANDLER_ROUTES`. A guest function also needs an entry in
  `src/server/guest/function-ids.ts` (ids are frozen: never rename or move one without keeping its old id).
- **An environment variable:** add it to `envSchema` in `src/platform/env.ts`, to `.env.example` with a one-line comment, and
  to the table in `docs/architecture.md` section 8. Read it only in the files the `env-only-at-the-edges` rule allows.
- **An integration_state key:** register it in `src/platform/state/keys.ts` first.
- **A change to the privacy notice's words** (the `privacy` strings in `src/routes/s.$token/-check-in/messages.ts`, and the
  `period` words its retention periods are written with): decide whether the meaning changed and bump
  `PRIVACY_NOTICE_VERSION`, and update `PRIVACY_NOTICE_TEXT_HASH`, in the same change (`privacy-notice.test.ts` fails until
  the hash matches).

## Commands

|                                                   |                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm dev`                                        | dev server on :3000 (needs a local Postgres and `.env.local`)                         |
| `pnpm typecheck` / `pnpm lint` / `pnpm lint:deps` | types (app and `public/sw.js`), ESLint (fails on any warning), import rules           |
| `pnpm check` / `pnpm format`                      | Prettier check / fix                                                                  |
| `pnpm test`                                       | unit tests, no database                                                               |
| `pnpm test:db`                                    | `*.db.test.ts` against a throwaway database in the local Postgres (about a minute)    |
| `pnpm test:e2e`                                   | builds, then HTTP and browser tests on the production build                           |
| `pnpm test:coverage`                              | unit tests with the coverage floor                                                    |
| `pnpm db:generate` / `pnpm db:migrate`            | write / apply migrations                                                              |
| `pnpm owner:create`, `pnpm seed:dev`              | owner account; a local stay with a working guest link                                 |
| `pnpm bench:mrz`, `pnpm scorecard`                | scanner read rate; monthly v1 success numbers                                         |
| `pnpm record:<vendor>`                            | refresh contract fixtures, staging credentials only                                   |
| `pnpm data:re-encrypt --yes`                      | rewrite every encrypted value under the current data key (runbook: a data key leaked) |

`pnpm lint` fails on any warning (`--max-warnings 0`); a rule is turned off only with a comment that says why.

Before you finish: `pnpm typecheck && pnpm lint && pnpm lint:deps && pnpm check && pnpm test`, plus the DB or e2e files for
what you touched, and `pnpm build` when a page or a module door changed (Start's import protection only runs in the build).

## Testing conventions

Tests first for risky logic. Fakes, not mocks (`src/integrations/fakes/`); the clock is injected (`now` is a parameter); no
sleeps, no real network, no real vendor call. DB tests use `resetDatabase` and run one file at a time. Each vendor port that
has a fake (access provider, booking source, guest messenger, notifier) has a contract suite that runs over the fake and the
real adapter on replayed exchanges; the ЕСТИ CSV channel (`RegistrationChannel`) has none and its own tests cover it. Guest and admin server functions are
checked by `src/server/server-fn-guards.test.ts`.

## Dependencies

Exact versions only (no `^`); Dependabot proposes updates weekly. Prefer the platform and what is already installed; a new
package needs a reason (size in the browser bundle: CI checks the entry chunk budget; licence; maintenance). Runtime
dependencies stay few: the migration script must run without dev dependencies. Do not change `package.json` or the lockfile
casually.

## Do not

- Put review or audit finding ids ("ARCH-2", wave numbers) in code, comments or commits. `decision N` references are fine.
- Commit secrets, `.env*` files, `.secrets/`, real document photos or any guest data. Put no real names, phone numbers,
  emails or addresses in code, tests or docs; use obviously fake values.
- Commit documents that describe open security gaps: the repository is public. Keep those outside git.
- Call a real vendor API from a test or a script, except a `record:<vendor>` run against staging by the owner.
- Edit an applied migration, relax a lint or dependency rule, or add a `catch` that swallows an error.
- Log, audit or alert on names, ID data, PINs, tokens or free text; alerts hold ids, apartment, dates, category and a link.
