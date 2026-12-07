# Payload CMS 4.0 beta - state as of 2026-11-21

Scope: planned multi-tenant SaaS (short-term-rental guest app), Next.js + Payload, Postgres, Railway, background jobs (calendar sync, smart-lock API calls).

Method: primary sources only. GitHub releases API, sparse checkout of `payloadcms/payload` at tag `v4.0.0-beta.11` (docs/, templates/, examples/, packages/), GitHub issues and discussions, payloadcms.com blog and `docs/beta`. Local checkout is the source of the `docs/*.mdx` files cited below; the same files are published under `https://payloadcms.com/docs/beta/...`. One non-Payload-owned source is used: the npm registry `dist-tags` (marked where used). Anything not confirmed from a primary source is labelled **UNCONFIRMED**. No version number below is invented; each comes from a cited file or release.

URL shorthand used below:
- `REL(tag)` = `https://github.com/payloadcms/payload/releases/tag/<tag>`
- `SRC` = `https://github.com/payloadcms/payload/blob/v4.0.0-beta.11`
- `DOCS` = `https://payloadcms.com/docs/beta`

---

## 1. Version, ETA, breaking changes, runtime requirements

### Latest 4.0 beta
- Latest beta is **4.0.0-beta.11**, published **2026-11-20T15:29:32Z**. Source: https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.11
- Beta series started with **4.0.0-beta.0 on 2026-10-09**; 12 betas (beta.0 to beta.11) in about six weeks, roughly one every 3-7 days. Source: GitHub releases list https://github.com/payloadcms/payload/releases (dates: beta.0 2026-10-09, beta.1 10-13, beta.2 10-16, beta.3 10-19, beta.4 10-22, beta.5 10-27, beta.6 10-29, beta.7 11-04, beta.8 11-10, beta.9 11-13, beta.10 11-17, beta.11 11-20).
- Before beta: canary builds (`4.0.0-canary.37` 2026-09-24 through `canary.39` 2026-10-08). Source: https://github.com/payloadcms/payload/releases/tag/v4.0.0-canary.39
- Install: `npx create-payload-app@beta`. Source: https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.0
- Beta docs live at `/docs/beta`, with a banner: "You are currently viewing documentation for Payload 4 beta. Some documentation may be incomplete or change before release." Source: https://payloadcms.com/docs/beta/getting-started/what-is-payload
- Current stable line is still **3.x**: latest 3.x release is **v3.94.1, 2026-11-20** (non-prerelease). Source: https://github.com/payloadcms/payload/releases/tag/v3.94.1 . npm `dist-tags` (npm registry, not Payload-owned, supplementary): `latest` = 3.94.1, `beta` = 4.0.0-beta.11, `canary` = 4.0.0-canary.20261121 (from `npm view payload dist-tags`, run 2026-11-21).

### Stable ETA
- **No stable date or ETA is published in any primary source I could reach. UNCONFIRMED / none stated.**
- Beta announcement (2026-10-19) gives no date: "building toward the full 4.0 release". It does not say whether the beta is production-ready. Source: https://payloadcms.com/posts/blog/payload-4-beta-redesigned-admin-tanstack-mcp
- Earlier official post (2026-06-09) only says: "goal to ship 4.0 as soon as possible" and "targeting a 4.0 beta within the next quarter, with the goal of a shorter path from beta to stable than we had with 3.0". No date. Source: https://payloadcms.com/posts/blog/payload-40-admin-ui-redesign-tanstack-mcp-and-more
- GitHub discussion "Payload 4.0 stable timeline..." (2026-10-08): the only replies are from non-maintainers (association NONE) who say they cannot give a date; no maintainer answer. Source: https://github.com/payloadcms/payload/discussions/18614
- No GitHub milestone for 4.0 exists (only milestones `v3.0` and `v3.1`). No open issues carry label `4.0`, `v4-candidate` or `v4-review`. Source: `gh api repos/payloadcms/payload/milestones` and label queries, https://github.com/payloadcms/payload/milestones
- The `4.0-bootstrap` and `4.0-rust-rewrite` branches are stale (last commits 2025-09-30 and 2024-04-01); they are not the 4.0 line. 4.0 development happens on `main`. Source: https://github.com/payloadcms/payload/branches

### Compatibility promise during beta
- Official versioning policy: "Canary and beta builds make no promises to each other. Migration guides only cover changes between stable versions." Also: anything labelled experimental or beta can change in minors. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/versioning.mdx
- Evidence of churn between betas (breaking-change notes in release bodies): Node minimum raised in beta.4 (24.22.1) and again in beta.9 (24.22.3), Lexical upgraded in beta.6, refresh tokens added in beta.7, `disableAuth` endpoint option and form-state util renames in beta.8, auth cookie prefix normalized in beta.10. Sources: https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.4 , .../v4.0.0-beta.6 , .../v4.0.0-beta.7 , .../v4.0.0-beta.8 , .../v4.0.0-beta.9 , .../v4.0.0-beta.10

### Runtime requirements
- **Node.js**: `^24.22.3 || >=26.13.1` (engines field on `payload`, `@payloadcms/next`, `@payloadcms/ui`). Node 25.x and 24.x below 24.22.3 are unsupported. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/payload/package.json , https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.9 , migration guide "Minimum supported Node.js version is now 24.22.3" (previously 18.20.2): https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/v4.mdx#L1366
- **Next.js**: `>=16.4.5 <17.0.0` (peerDependency of `@payloadcms/next`). Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/next/package.json , migration guide: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/v4.mdx#L1370
- **React / React DOM**: `^19.3.1` (peerDependency of `@payloadcms/ui`; migration guide). TanStack Start apps also need `@vitejs/plugin-rsc` `^0.5.38`. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/ui/package.json , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/v4.mdx#L1370
- **TypeScript**: minimum 6.0.3. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/v4.mdx#L1376
- Template pins for reference: `next 16.4.6`, `react 19.3.1`, `typescript 6.0.3`, `pnpm ^9 || ^10 || ^11`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/templates/blank/package.json
- The Next.js and React minimums include fixes for GHSA-xqc2-xf4c-x3h3 / GHSA-673q-mjm6-r5xr and the "November 2026 Next.js security release". Source: migration guide L1370 above.

### Main breaking changes vs 3.x (from the official migration guide)
Full list (about 2,700 lines): https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/v4.mdx (published: https://payloadcms.com/docs/beta/migration-guide/v4). A codemod exists: `npx @payloadcms/codemod` (idempotent) - https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/v4.mdx#L11 . Those that matter most for this project:

| Change | Detail | Source (v4.mdx line) |
|---|---|---|
| Local API access enforced by default | `overrideAccess` now defaults to `false` on Local API ops AND on `payload.jobs.queue/run/runByID/cancel`. Trusted server code (cron, seed, job handlers) must pass `overrideAccess: true`. | L201-L233 |
| Default query depth | omitted `depth` now = 1 (was 2); `defaultDepth: 2` restores. | L379 |
| Versions on by default | every non-auth collection/global gets a `_<slug>_versions` table (max 100/doc) unless `versions: false`. Needs a DB migration. | L403 |
| Authorship on by default | injects `createdBy`/`updatedBy` polymorphic relationships on all collections/globals once any auth collection exists; adds `_rels` rows on SQL. Opt out with `authorship: false`. | L454 |
| Version read access | inherits collection `read` access instead of "authenticated user". | L437 |
| Sharp removed from core | image resizing is now `@payloadcms/transformer-sharp` under `upload.transformers`; `imageSizes` -> `variants`; DB field `sizes` -> `variants` needs the predefined `sizes-to-variants` migration (not a plain generated migration, which would drop data). | L2220-L2330 |
| Storage adapters | must go under top-level `storage: []`, not `plugins`. Uploadthing adapter removed. | L1974, L2165 |
| Custom bin scripts | `config.bin` removed; use `cli.commands` + `defineCLICommand`. | L264 |
| Cookies / JWT | `cookiePrefix: ''` now becomes `payload` (cookie `payload-token`); JWT header now carries `authVersion: 1`, tokens from unpatched releases are rejected (users must re-login). | L136, L150 |
| API keys | pre-3.46.0 keys must be regenerated; `enableAPIKey` removed; new `apiKeyLast4` column. | L2422, L2701 |
| Jobs | `payload-jobs` collection denies generic CRUD by default; `processing` flag replaced by `processingUntil` lease; `processingToken` claim; new always-on `payload-jobs-stats` global and `concurrencyKey` field; cron strict ranges; `TaskType`/`WorkflowTypes` renamed `TaskSlug`/`WorkflowSlug`. Custom DB adapters must implement `updateJobs`. | L1756-L1919 |
| Admin framework-agnostic | `@payloadcms/ui` no longer depends on `next`; custom admin code must import `useRouter`, `usePathname`, `PayloadLink` etc. from `@payloadcms/ui`; `@payloadcms/next/{client,rsc,templates}` subpath exports moved to `@payloadcms/ui`. TanStack Start is now a supported framework. | L850-L940 |
| Styles | SCSS -> plain CSS; `--theme-*` vars replaced by `--color-*` tokens; `--theme-elevation-*` removed. | L2632 |
| Plugins | plugin definitions require a slug and named options (`definePlugin`). | L834 |
| Rich text | Slate removed; Lexical only (do not upgrade to 4.0 if still on Slate). | L1380 |
| Uploads | `upload.abortOnLimit` now `true` (HTTP 413 instead of silent truncation); originals/file history retained; S3 client uploads use multipart for >= 64 MiB. | L2708, L2354, L2155 |
| Localization | `defaultLocalePublishOption` removed (publish active locale by default); `localizeStatus` per-locale `_status`; `allowLocalizedWithinLocalized` flag removed. | L1938, L1952 |
| Required DB migration | "Payload 4 adds new tables and columns. On SQL adapters ... generate one migration after upgrading with `payload migrate:create` ... run it with `payload migrate`." | L21 |

Release-note headline features of beta.0: Admin UI redesign, TanStack support, dashboard components, accessibility, hierarchies, tags, grid view, file-upload versions, rewritten MCP, codemods. Source: https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.0

---

## 2. Postgres adapter in 4.x

- **Drizzle-based: yes.** `@payloadcms/db-postgres` "leverages Drizzle ORM and `node-postgres`". Pinned: `drizzle-orm 0.45.2`, `drizzle-kit 0.31.7`, `pg 8.20.0` at beta.11. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/database/postgres.mdx , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/db-postgres/package.json
- Other adapter options relevant here: `schemaName` (experimental, defaults `public`), `idType` (`serial`|`uuid`), `readReplicas` + `readReplicasAfterWriteInterval`, `blocksAsJSON`, `push`, `migrationDir`, `transactionOptions`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/database/postgres.mdx
- **Migration workflow (same model as 3.x):**
  - Dev: Drizzle `push` is on by default in dev; schema auto-syncs. Do not mix push and migrations on the same dev DB (a `dev` batch `-1` row is written to `payload_migrations`).
  - Create: `payload migrate:create [name]` (flags `--skip-empty`, `--force-accept-warning`); files in `src/migrations` by default; each exports `up`/`down`; each runs in a transaction when the adapter supports it.
  - Run: `payload migrate` (also `migrate:status|down|refresh|reset|fresh`). Docs recommend a CI/build script `payload migrate && pnpm build`; "In relational databases, migrations will be **required** for non-development database environments."
  - Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/database/migrations.mdx , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/configuration/cli.mdx
- The `with-postgres` template ships a committed initial migration (`src/migrations/20261117_180953_initial.{ts,json}` + `index.ts`). Source: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/templates/with-postgres/src/migrations
- **Native row-level / tenant scoping: none found.** No mention of Postgres RLS, tenant columns or per-tenant schemas in `docs/database/*`, `packages/db-postgres`, `packages/drizzle` (searched for "row level", "RLS" - only hits are an unrelated docs page on "row-level" blocks UI and an AI-tooling bullet about access-control patterns). Tenant isolation is application-level (tenant field + access-control `where` constraints) via the multi-tenant plugin - see section 3. Sources: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/docs/database , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/getting-started/ai-tooling.mdx . (This is an absence-of-evidence finding at tag beta.11; label **UNCONFIRMED** for any later branch.)
- Known gotcha: once `push` has touched a DB, `payload migrate` shows an interactive prompt that hangs in non-interactive CI/Docker; reporter says `--force-accept-warning` is already honored on `main` (4.x) but not on 3.x. Source: https://github.com/payloadcms/payload/issues/19062 (open). Relevant to Railway deploy hooks: run migrations against a DB that never saw dev push, or confirm the flag on 4.x before relying on it (**UNCONFIRMED** on beta.11 specifically).

---

## 3. Multi-tenancy

### Does `@payloadcms/plugin-multi-tenant` support 4.x?
- **Yes.** Published and versioned with the monorepo: `@payloadcms/plugin-multi-tenant` **4.0.0-beta.11** (`peerDependencies: payload, @payloadcms/ui` at the same version). npm `beta` dist-tag = 4.0.0-beta.11 (npm registry, supplementary). It is built on the 4.x `definePlugin` API. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/plugin-multi-tenant/package.json , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/plugin-multi-tenant/src/index.ts
- Actively maintained during the beta (fixes on 2026-11-03, 11-04, 11-09, 11-16). Source: https://github.com/payloadcms/payload/commits/main/packages/plugin-multi-tenant/src

### How it scopes data
- Adds a `tenant` relationship field to each listed collection; front end queries by tenant (`where: { 'tenant.slug': ... }`, `overrideAccess: false`). Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/plugins/multi-tenant.mdx
- **Access control**: wraps the collection access functions (`read/create/update/delete/readVersions/unlock/validate`) with tenant constraints based on the user's `tenants` array; override via `accessResultOverride`, or opt out with `useTenantAccess: false`. Source: docs/plugins/multi-tenant.mdx (options block) and `packages/plugin-multi-tenant/src/utilities/addCollectionAccess.ts` - https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/packages/plugin-multi-tenant/src/utilities
- **Write enforcement**: create/update is rejected if the user assigns a tenant they are not a member of (also on drafts/autosave via a `beforeValidate` hook). Skipped for `userHasAccessToAllTenants` users, other auth collections, unchanged tenant, and Local API calls with no user. Local API calls that pass a `user` are checked even with `overrideAccess: true`. Source: docs/plugins/multi-tenant.mdx, "Tenant write enforcement".
- **Admin tenant selector**: tenant picker in the admin nav; stored in a `payload-tenant` cookie; filters list views and relationship fields by selected tenant; hook `useTenantSelection()` from `@payloadcms/plugin-multi-tenant/client`. Sources: docs/plugins/multi-tenant.mdx; `src/providers/TenantSelectionProvider` - https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/packages/plugin-multi-tenant/src/providers
- **Per-tenant domains**: not a plugin feature. Docs show Next.js `rewrites()` keyed on the `host` header (`/[tenantDomain]/[slug]`). The official example adds a `domain` text field to `tenants` and an `afterLogin` hook that sets the `payload-tenant` cookie from the request host; example routes `(app)/tenant-domains/[tenant]/...` and `(app)/tenant-slugs/[tenant]/...`. The example also notes an open CORS policy is needed because tenant domains are dynamic. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/plugins/multi-tenant.mdx , https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/examples/multi-tenant (README and `src/collections/Users/hooks/setCookieBasedOnDomain.ts`)
- **Delete cascade**: by default deleting a tenant also deletes its documents and removes it from users (`cleanupAfterTenantDelete`, default `true`); docs warn to lock down tenants-collection access. Source: docs/plugins/multi-tenant.mdx.

### Limits / how it handles the cases you asked about
- **Globals per tenant**: Payload `globals` are not tenant-scoped. Use a collection with `isGlobal: true` ("1 doc per tenant"); README: "globals need to actually be configured as collections". Sources: docs/plugins/multi-tenant.mdx ("Ability to create 'global' like collections, 1 doc per tenant"); https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/plugin-multi-tenant/README.md
- **Users in several tenants**: yes. The plugin adds a `tenants` array on the admin users collection (`tenant` relationship per row); `tenantsArrayField` options and `rowFields` allow extra per-row fields. Sources: docs/plugins/multi-tenant.mdx (`tenantsArrayField`); example config https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/examples/multi-tenant/src/payload.config.ts
- **Roles per tenant**: not built in, but the example does it with a `roles` select inside the `tenants` array row (`tenant-admin`, `tenant-viewer`) via `rowFields`, plus a global `super-admin` role through `userHasAccessToAllTenants`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/examples/multi-tenant/src/collections/Users/index.ts . You write the role-checking access functions yourself.
- **Only listed collections are scoped.** Internal collections are not tenant-aware, e.g. `payload-locked-documents` has fixed access: a user of tenant A can list, create and delete lock rows of tenant B (reproduced on 3.94.0; open, labelled `security-report`). Source: https://github.com/payloadcms/payload/issues/19709
- **Unique fields are not tenant-scoped** (e.g. media `filename` uniqueness is global across tenants). Source: https://github.com/payloadcms/payload/issues/15151 (open, filed 2026-01-09).
- Open plugin bugs at time of writing: assign-tenant modal opens behind a nested drawer (#19559), tenant-create form wiped on failed validation (#16953), race condition producing false "invalid relationship" errors (#16462). Source: https://github.com/payloadcms/payload/issues?q=is%3Aissue+is%3Aopen+label%3A%22plugin%3A+multi-tenant%22
- `isGlobal` redirect bug for tenant-scoped users (#19420, reported on 3.93.0): fix commit `b728638` "correct global redirect props (#19471)" (2026-11-09) is an ancestor of `v4.0.0-beta.11`, though the issue is still open. Sources: https://github.com/payloadcms/payload/issues/19420 , https://github.com/payloadcms/payload/commit/b728638
- **Official example is NOT on 4.x**: `examples/multi-tenant/package.json` pins `next ^15.4.10`, `react ^19.2.1`, `@payloadcms/db-postgres ^3.25.0` and `latest` for the rest (which npm resolves to 3.94.1). Treat it as a 3.x reference. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/examples/multi-tenant/package.json
- There is **no `multi-tenant` template**: `create-payload-app` offers `blank`, `blank-tanstack`, `website`, `ecommerce`, `with-cloudflare-d1`, `plugin`. Multi-tenant exists only as `examples/multi-tenant`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/create-payload-app/src/lib/templates.ts
- Inference (not documented; **UNCONFIRMED**): the `payload-jobs` collection has no tenant field, so tenant context for calendar-sync and smart-lock jobs has to travel in the job `input` and job handlers must run with explicit tenant-aware queries.

---

## 4. Jobs queue

Docs: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/docs/jobs-queue (overview, tasks, workflows, jobs, queues, schedules).

### Defining work
- **Tasks**: `jobs.tasks: [{ slug, inputSchema, outputSchema, handler, retries, concurrency, schedule, onFail, onSuccess }]`. Handler returns `{ output }`; throw to fail (the old `{ state: 'failed' }` return is removed in 4.0). Source: docs/jobs-queue/tasks.mdx L20-L110; migration guide L1862.
- **Workflows**: ordered groups of tasks (`inlineTask` or named tasks), retried from the point of failure; workflow-level `retries`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/jobs-queue/workflows.mdx
- **Queueing**: `payload.jobs.queue({ task | workflow, input, queue, waitUntil, overrideAccess: true })`. In 4.x you must pass `overrideAccess: true` for trusted server code. Source: docs/jobs-queue/overview.mdx; migration guide L201-L233.
- **Schedules (cron)**: `schedule: [{ cron: '0 8 * * *', queue: 'emails' }]` on a task/workflow only *queues* jobs; something else must execute the schedule and something must run the jobs. Cron syntax is strict in 4.x: `*/N` or `start-end/N`; `/N` and `M/N` throw `TypeError`. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/jobs-queue/schedules.mdx , migration guide L1887.
- One-off future work: `waitUntil` date on the queued job. Source: docs/jobs-queue/schedules.mdx.

### Running workers in a separate process/service (Railway worker service)
- **Recommended for dedicated servers: the Payload CLI, separate process**:
  - `pnpm payload jobs:run --cron "*/5 * * * *" --queue myQueue --handle-schedules` (runs due jobs and also queues due schedules); other flags `--limit N`, `--all-queues`.
  - Schedule-only: `pnpm payload jobs:handle-schedules --cron "..." --queue q` or `--all-queues`.
  - Global `--cron` flag keeps the CLI process alive and re-runs the command on a cron schedule.
  - Docs example shows `app` and one-or-more `worker-*` services with different queues. Config location is found from the project dir or `PAYLOAD_CONFIG_PATH`.
  - Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/jobs-queue/queues.mdx (section "Bin script (Recommended for Dedicated Servers)"), https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/configuration/cli.mdx ("Running commands on a schedule"), command source https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/payload/src/cli/commands/jobs/run.ts
- **`autoRun`** (alternative): `jobs.autoRun: [{ cron, queue, limit, disableScheduling }]` runs inside the web process; it both queues schedules and runs jobs unless `disableScheduling: true`. `jobs.shouldAutoRun(payload)` can veto a run. Docs say it is for always-on servers, not serverless. Source: docs/jobs-queue/queues.mdx, docs/jobs-queue/overview.mdx.
- **Pitfall (documented)**: using `jobs:handle-schedules` AND `autoRun` for the same queue duplicates scheduled jobs. Pick one approach per queue. Source: docs/jobs-queue/overview.mdx ("Duplicate job scheduling").
- **HTTP endpoint** `GET /api/payload-jobs/run?queue=...&limit=...` (and `/handle-schedules`) for external cron; guard via `jobs.access.run`. The `website` template already sets `jobs.access.run` to accept a `CRON_SECRET` bearer. Sources: docs/jobs-queue/queues.mdx; https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/templates/website/src/payload.config.ts
- **Local API**: `payload.jobs.run({ queue, limit, allQueues, where, overrideAccess: true })`, `runByID`. Source: docs/jobs-queue/queues.mdx.

### Retries
- Per-task `retries` (number, or object with `attempts`, `backoff: { type: 'fixed' | 'exponential', delay: ms }`, `shouldRestore`). Workflow `retries` is inherited by tasks unless the task sets its own; `0` fails the whole workflow on first failure. On retry a succeeded task is restored (not re-run) unless `shouldRestore: false`. Sources: docs/jobs-queue/tasks.mdx L34, L490-L560; type definition https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/payload/src/queues/config/types/taskTypes.ts#L135
- Crash recovery: running jobs hold a renewable `processingUntil` lease (default 20 min, safety buffer 30 s; `jobs.processingLease.{duration,safetyBuffer}`); if a worker dies the lease expires and another runner can claim the job; a worker crash does not consume retries. Source: docs/jobs-queue/queues.mdx ("Processing Leases"); migration guide L1854.
- Handlers should be idempotent: docs note retries can cause a task to run more than once. Source: docs/jobs-queue/tasks.mdx L426-L432.

### Concurrency
- **Between workers**: claim is atomic via `processingToken` (4.0). Migration guide: custom adapters "must now implement `updateJobs` so Payload can use a unique `processingToken` when claiming jobs and prevent multiple workers from running the same job"; official adapters implement it. This safe multi-worker claim is **4.0-only**; the 3.x Mongo claim is racy per a community report (non-maintainer, unconfirmed by maintainers; the 4.0 fix is PR #17441). Sources: migration guide L1848; https://github.com/payloadcms/payload/discussions/18614
- **Within a runner**: jobs picked up in one run execute **in parallel** by default (`Promise.all`); the internal runner option `sequential: true` exists but the built-in `jobs:run` CLI command does not pass it (inputs: `allQueues`, `handleSchedules`, `limit`, `queue`). Default limit per run is 10 (docs). Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/payload/src/queues/operations/runJobs/index.ts#L56 , run.ts above, docs/jobs-queue/queues.mdx.
- **Per-key exclusivity**: `concurrency: ({ input }) => 'sync:' + input.calendarId` or object `{ key, exclusive, supersedes, queue }`; same key never runs in parallel (e.g. one calendar sync at a time per property or one lock command per lock). `supersedes: true` deletes older pending jobs with the same key. Key is global across queues unless you embed the queue name. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/jobs-queue/workflows.mdx#L345
- Priority/order: `processingOrder` (FIFO default) globally or per queue; separate named queues for e.g. lock commands vs calendar sync. Source: docs/jobs-queue/queues.mdx.
- Jobs collection is hidden and denies generic CRUD by default; read-only admin visibility needs `jobsCollectionOverrides`. Source: docs/jobs-queue/overview.mdx ("Inspecting Jobs"); migration guide L1756.
- Related open bugs: scheduled publish jobs not deleted when document deleted (#19448), scheduled unpublish only affects default locale when `_status` is localized (#19674), concurrent scheduled publish/unpublish (#19451, sqlite). Sources: https://github.com/payloadcms/payload/issues/19448 , /19674 , /19451

---

## 5. Localization

- Field-level: `localized: true` on any named field (arrays/blocks included); stored as an object keyed by locale. Changing an existing field to/from localized loses existing data without a migration. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/configuration/localization.mdx
- Config: `localization: { locales: [...strings or { code, label, rtl, fallbackLocale }], defaultLocale, fallback: true, filterAvailableLocales }`. `fallback` defaults to `true`; per-locale `fallbackLocale` (single or array). Per-request `?locale=` and `?fallback-locale=` (REST), `locale`/`fallbackLocale` args (GraphQL/Local API); fallback can be disabled with `none`/`false`/`null`. Source: docs/configuration/localization.mdx.
- `filterAvailableLocales` can scope locales per tenant (docs show a multi-tenant example reading the tenant cookie). Source: docs/configuration/localization.mdx.
- **4.x new**: when drafts are enabled and a collection has a localized field, `_status` becomes per-locale; publish/unpublish act on the active locale by default (`publishAllLocales` / `unpublishAllLocales` opt-in); the admin Publish button defaults to active locale. Source: docs/configuration/localization.mdx ("Status Localization"); migration guide L1952.
- Admin UI i18n (interface language) is separate: `@payloadcms/translations`, 30+ languages. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/configuration/i18n.mdx
- **Built-in/plugin content translation (machine or AI): none found** among official packages at beta.11 (package list: admin-bar, codemod, create-payload-app, db-*, drizzle, email-*, graphql, kv-redis, live-preview*, next, payload-cloud, plugin-cloud-storage/ecommerce/form-builder/import-export/mcp/multi-tenant/nested-docs/redirects/search/sentry/seo/stripe, richtext-lexical, sdk, storage-*, tanstack-start, transformer-sharp, translations, typescript-plugin, ui). Source: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/packages . Community plugins would not be a primary source; **UNCONFIRMED**.
- Blog says "Support for localized files ... is also planned" (i.e. not shipped). Source: https://payloadcms.com/posts/blog/payload-4-beta-redesigned-admin-tanstack-mcp
- Open 4.x localization bugs: `localize-status` predefined Postgres migration crashes with "query.getSQL is not a function" (#19404) and unpublishes docs whose latest draft is newer than published (#19405); unpublishing one locale validates its content (#19658); duplicate drafts only the current locale (#19621). Sources: https://github.com/payloadcms/payload/issues/19404 , /19405 , /19658 , /19621

---

## 6. Auth

- **2FA/TOTP/passkeys: not native, no official plugin.** Grepping docs and `packages/{payload,ui,next}/src` for TOTP, 2FA, MFA, passkey, WebAuthn, one-time password finds no feature (only unrelated hits). No `plugin-*` auth package in the official list. Sources: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/docs/authentication , https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/packages . Community plugins: **UNCONFIRMED** (not a primary source).
- **API keys**: `auth: { useAPIKey: true }` on any auth collection; per-user, non-expiring; shown once, then masked (`apiKeyLast4`); revoke by `apiKey: null` (4.0); changing `PAYLOAD_SECRET` invalidates keys; pre-3.46.0 keys must be regenerated. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/authentication/api-keys.mdx , migration guide L2422, L2701.
- **Custom strategies**: `auth.strategies: [{ name, authenticate({ payload, headers, canSetHeaders, req }) }]` returns `{ user: { collection, ...doc } | null, responseHeaders? }`. The returned user must be a document of an auth-enabled collection; set `disableLocalStrategy: true` to replace email/password. Strategies are not hot-reloaded. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/authentication/custom-strategies.mdx
- **Token-based guest session that is not a Payload user** - documented building blocks (design choice is my inference, **UNCONFIRMED** as a recommended pattern):
  1. Endpoint option `disableAuth: true` (added beta.8): Payload skips auth strategies, `req.user` stays `null`, and the handler authenticates itself (docs suggest `req.payload.auth()` where applicable). Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/rest-api/overview.mdx#L596 , https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.8
  2. Or a dedicated auth collection (e.g. `guests`) with `disableLocalStrategy` + custom strategy that validates a booking token from `headers` (still a Payload document, so it appears in Admin and counts as an auth collection).
  3. `createAuthToken({ collectionConfig, email, label, ... })` can start sessions with custom `type`/`label`/`metadata`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/authentication/overview.mdx#L286
  4. Or keep guest tokens entirely outside Payload (Next.js route handlers / middleware) and use Local API with `overrideAccess: true` plus manual tenant filtering.
- Other 4.x auth features: `auth.refreshTokens` (refresh tokens usable after token expiry, one-time use, requires `useSessions`); sessions with `label/type/metadata`; password hashing PBKDF2-SHA256, 600,000 iterations (configurable via `auth.passwordHashIterations`); `maxLoginAttempts`/`lockTime`; `verify`. Source: docs/authentication/overview.mdx.
- JWT: decoded payload shape unchanged but protected header now has `authVersion: 1`; external minters of Payload-compatible JWTs must set it. Source: migration guide L150.

---

## 7. Admin customization in 4.x

- **Custom views**: `admin.components.views` - replace built-ins (`dashboard`, collection/document views) or add new views with `{ Component, path }`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/custom-components/custom-views.mdx
- **Dashboard**: can be replaced wholesale, or extended with the **Modular Dashboard** widgets (`admin.dashboard.widgets: [{ slug, Component, fields, minWidth, maxWidth }]`, server components receiving `WidgetServerProps`, `defaultLayout`). The docs banner says it is **experimental** ("may change in future releases. Use at your own risk."). Built-in widgets seen in the generated import map: WelcomeWidget, CollectionCards, CollectionQueryWidget, ActivityWidget, UploadDropzoneWidget. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/custom-components/dashboard.mdx , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/templates/with-postgres/src/app/(payload)/admin/importMap.js
- **Custom components**: referenced by path strings in config and resolved through the generated import map; root components include `Nav` ("sidebar / mobile menu"). Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/custom-components/overview.mdx , root-components.mdx.
- **Theming**: Admin UI redesigned with design tokens as global CSS variables (`--color-*`, `--ramp-*`), SCSS toolchain removed; `custom.css` in `(payload)` is the intended hook. Sources: migration guide L2632; https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/admin/customizing-css.mdx
- **Framework**: custom admin code must use framework-agnostic hooks/components from `@payloadcms/ui` (see section 1). Source: migration guide L850.
- **Mobile**: no official statement that the admin is mobile-optimized (**UNCONFIRMED**). Evidence is mixed: the Nav docs mention a "mobile menu"; WCAG 2.2 AA is officially "In Progress" (https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/admin/accessibility.mdx); and an open bug shows the document bar overflowing at 375 px on a fresh blank project (reported on 3.93.0): https://github.com/payloadcms/payload/issues/19690 . For a guest app, the guest UI is your own Next.js frontend; mobile quality of the admin only matters to hosts.
- Other open admin issues in 4.x: sidebar/template recreated on every navigation (#19777), autosave/form-state response overwrites in-flight edits (#19797, #19368), dashboard crash with `cacheComponents` (#19570). Sources: https://github.com/payloadcms/payload/issues/19777 , /19797 , /19368 , /19570

---

## 8. Storage adapters and image resizing

- Official adapters: `@payloadcms/storage-s3`, `-azure`, `-gcs`, `-r2`, `-vercel-blob` (Uploadthing removed). Must be registered in top-level `storage: [...]`, not `plugins`. Sources: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/packages , migration guide L1974, L2165.
- **S3-compatible**: `@payloadcms/storage-s3` accepts an S3 client `config` (`endpoint`, `region`, `forcePathStyle`, credentials); docs show the R2 case (`endpoint: process.env.R2_ENDPOINT`, `forcePathStyle: true`, separate public URL). That is the documented S3-compatible pattern; Railway bucket or MinIO specifics are **UNCONFIRMED** from Payload sources. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/upload/storage-adapters.mdx#L204
- Features: `clientUploads` (direct-to-bucket via `POST /api/upload-instructions`; resumable multipart for files >= 64 MiB, `upload.transfer.multipartThreshold`), `signedDownloads` (presigned URLs), per-collection `prefix` (now always inserted as a hidden field). With multipart: needs S3 permissions `s3:PutObject`, `AbortMultipartUpload`, `ListMultipartUploadParts`, `GetObject`, `DeleteObject`; adds hidden `payload-upload-sessions` collection/table (needs a migration). Sources: docs/upload/storage-adapters.mdx L66-L147; migration guide L2155, L2340.
- **Image resizing**: moved out of core into `@payloadcms/transformer-sharp`, registered via `upload.transformers: [sharpTransformer({ collections: { media: { variants: [...] } } })]`. Variants stored under `variants` (renamed from `sizes`). Request-time resizing (`?width=400`) is new and **off by default** (`dynamic: true` to enable; docs have a "securing dynamic resizing" section). Registering any transformer routes file requests through a transformer-aware handler (file must belong to an upload doc; `access.read` may run twice). Source: migration guide L2220-L2340; https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/upload/transformers.mdx
- Docs inconsistency: `docs/getting-started/installation.mdx` still shows `import sharp from 'sharp'` and a top-level `sharp` config key, which the migration guide says was removed. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/getting-started/installation.mdx#L215
- Open issues: no cap on source pixels in transformer-sharp (decompression bomb, #19534); EXIF-rotated images upscaled past `withoutEnlargement` with a focal point (#19165); file URLs get trailing slash when Next `trailingSlash` is on (#19292); `clientUploads` prefix/filename-collision bug (#19246). Sources: https://github.com/payloadcms/payload/issues/19534 , /19165 , /19292 , /19246
- Uploads now default to rejecting oversized files with HTTP 413 (`upload.abortOnLimit: true`). Source: migration guide L2708.

---

## 9. Official project structure (current templates)

Templates in repo: `blank`, `blank-tanstack`, `website`, `ecommerce`, `with-cloudflare-d1`, `with-postgres`, `with-vercel-mongodb`, `with-vercel-postgres`, `with-vercel-website`, `plugin`; `create-payload-app` exposes `blank`, `blank-tanstack`, `website`, `ecommerce`, `with-cloudflare-d1`, `plugin`. Source: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/templates , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/packages/create-payload-app/src/lib/templates.ts

### `templates/blank` and `templates/with-postgres` (Next.js)
```
src/
  app/
    (frontend)/{layout.tsx, page.tsx, styles.css}
    (payload)/
      admin/[[...segments]]/{page.tsx, not-found.tsx}
      admin/importMap.js            <- generated, never hand-edit
      api/[...slug]/route.ts        <- REST_GET/POST/PATCH/PUT/DELETE/OPTIONS
      api/graphql/route.ts
      api/graphql-playground/route.ts
      custom.css
      layout.tsx                    <- RootLayout, imports ./admin/importMap.js
    my-route/route.ts
  collections/{Users.ts, Media.ts, Folders.ts, Tags.ts}   (blank; with-postgres has Users+Media)
  migrations/{<ts>_initial.ts, <ts>_initial.json, index.ts}  (with-postgres only)
  payload.config.ts
  payload-types.ts
tests/{e2e, int, helpers}
```
- `tsconfig.json` paths: `"@/*": ["./src/*"]`, `"@payload-config": ["./src/payload.config.ts"]`. `next.config.ts` wraps with `withPayload` from `@payloadcms/next/withPayload`. Scripts include `"payload": "cross-env NODE_OPTIONS=--no-deprecation payload"` and `"build": "... payload build"`. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/templates/blank/tsconfig.json , .../next.config.ts , .../package.json , https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/templates/with-postgres
- `with-postgres` config sets `admin.importMap.baseDir: path.resolve(dirname)` and `upload.transformers: [sharpTransformer()]`; it also ships a `Dockerfile` (Node 24.22.3-alpine; expects Next `output: 'standalone'`) and `docker-compose.yml`. Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/templates/with-postgres/src/payload.config.ts , .../Dockerfile

### `templates/website`
```
src/
  access/  app/(frontend)/{[slug], posts, search, (sitemaps), next/{preview,exit-preview,seed}}  app/(payload)/...
  blocks/<BlockName>/{config.ts, Component.tsx}
  collections/{Pages, Posts, Users}/   components/   endpoints/seed/   fields/
  Footer/ Header/ (config.ts + Component + hooks/)   heros/   hooks/   plugins/   providers/   search/   utilities/
  payload.config.ts
```
Uses feature folders (blocks/heros/Header/Footer each hold the Payload config plus the React component). Default DB is Mongo in this template; `jobs.access.run` accepts a `CRON_SECRET`. Source: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/templates/website/src , .../src/payload.config.ts

### `templates/blank-tanstack`
`src/app/{__root.tsx, _frontend.tsx, _frontend/, _payload.tsx, _payload/{admin.$.tsx, admin.index.tsx, api.$.ts, custom.css, importMap.js, server.functions.ts}}`, plus `src/router.tsx`, `src/routeTree.gen.ts`, `vite.config.ts`. Source: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/templates/blank-tanstack ; docs "Project Structure": https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/admin/overview.mdx#L28

### `examples/multi-tenant` (only multi-tenant reference; 3.x-era deps, see section 3)
```
src/
  access/isSuperAdmin.ts
  app/(app)/{page.tsx, layout.tsx, tenant-domains/[tenant]/..., tenant-slugs/[tenant]/...}
  app/(payload)/{admin/..., api/..., custom.scss, layout.tsx}
  app/components/{Login, RenderPage}
  collections/{Pages, Tenants, Users}/{index.ts, access/, hooks/, endpoints/}
  utilities/  payload.config.ts  payload-types.ts  seed.ts
```
Source: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11/examples/multi-tenant

### Things tied to structure
- **Import map**: generated at `app/(payload)/admin/importMap.js` (or `src/app/...`); regenerated at startup, on HMR, and via `payload generate:importmap` (also done by `payload build`). `layout.tsx` imports it via a relative path. If you move `(payload)`, change `admin.importMap.baseDir` / `importMapFile` and the `layout.tsx` import; component path strings in config are resolved through the map. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/custom-components/overview.mdx#L143 , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/admin/admin-panel-location.mdx , https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/configuration/cli.mdx
- **`payload.config.ts` location**: "generally at the root of your repository, or next to your `/app` folder"; templates keep it at `src/payload.config.ts` and alias `@payload-config`. The CLI (migrations, jobs worker, importmap) finds it from the project dir or `PAYLOAD_CONFIG_PATH`. Sources: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/getting-started/installation.mdx#L197 , docs/configuration/cli.mdx
- **Route group**: `(payload)` scopes admin layouts/styles and owns `<html>` (via `RootLayout`); your own app goes in a sibling group (`(frontend)`, `(app)`, or any name; installation docs say the name does not matter). The admin panel provides the whole HTTP layer (REST, GraphQL routes live in the same Next app). Sources: docs/admin/overview.mdx L28-L60; docs/getting-started/installation.mdx L110-L150.
- **Custom commands** (e.g. a worker entry or seed) register in `payload.config.ts` under `cli.commands` as import-path strings resolved relative to the config. Source: migration guide L264.
- Which files are generated vs editable (`layout.tsx`, `page.tsx`, `route.ts`, `custom.css` are templates; `importMap.js` is regenerated). Source: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/admin/admin-panel-location.mdx#L187

---

## 10. Known issues / gotchas reported for the 4.0 beta

Open issues created since beta.0 (2026-10-09) form a large set (the first 100 listed by GitHub search were all open bugs). Highest-impact for this project:

**Data integrity / Postgres**
- beta.11 regression: nested array rows are saved under the wrong parent row on create/update (`4.0.0-beta.10` is correct on the same code). Open, 2026-11-20. https://github.com/payloadcms/payload/issues/19798 . No fix commit on `main` as of 2026-11-21 (latest main commit `ce66418`, 2026-11-21).
- Nested block rows not deleted when parent block removed and reappear in other blocks (#19322); after reordering array rows a row inherits a polymorphic relationship from another (#19659). https://github.com/payloadcms/payload/issues/19322 , /19659
- Transactions: a failing Local API op rolls back a transaction the caller owns, later writes commit outside it (#19657, v4); bulk update/delete can commit some docs after another doc's hook rolls back the shared transaction (#19819, reported on 3.94.0); `commitTransaction` resolves when COMMIT fails (#18653). https://github.com/payloadcms/payload/issues/19657 , /19819 , /18653
- OR filters on two text fields in the same block throw duplicate JOIN alias (#19459); join onto drafts collection ambiguous `parent_id` (#19478); hot reload empties `config.blocks` and crashes schema build in dev (#19267). https://github.com/payloadcms/payload/issues/19459 , /19478 , /19267
- `localize-status` migration bugs (see section 5): #19404, #19405.

**Security / multi-tenant**
- `payload-locked-documents` cross-tenant read/create/delete (#19709, open; reported on 3.94.0 so not beta-specific). https://github.com/payloadcms/payload/issues/19709
- Scheduled publish/cancel handler does not enforce target-document update access for admin users (#19192). https://github.com/payloadcms/payload/issues/19192

**Tooling / deployment**
- `payload generate:importmap` crashes on a new Next.js app under Node 26.9.0 (tsx/undici "Illegal constructor"); reported on 3.93.0 (#19475). https://github.com/payloadcms/payload/issues/19475
- `payload migrate` hangs in CI/Docker after dev push (#19062, see section 2).
- TanStack Start only: generated `unknown` JSON types break `createServerFn` return checks (#19783). Not relevant if you stay on Next.js.
- Codemod silently skips spread/non-literal `overrideAccess` call sites (#18874); migration-guide errors (#19509, #19401). https://github.com/payloadcms/payload/issues/18874

**Admin UX**
- Admin template/nav re-render on every navigation (#19777); autosave overwrites in-flight edits (#19797); document bar overflows at 375 px (#19690); Monaco crash in dev drawers (#19671).

**Meta**
- Official docs are labelled incomplete for the beta, and some pages are stale (installation `sharp`). Prereleases are explicitly exempt from compatibility promises (versioning.mdx).
- Search of issues for Railway-specific problems found none (UNCONFIRMED either way; Railway is not covered by Payload docs).

---

## Source index (primary)
- Releases: https://github.com/payloadcms/payload/releases (v4.0.0-beta.0 .. beta.11; v3.94.1)
- Repo at tag: https://github.com/payloadcms/payload/tree/v4.0.0-beta.11 (docs/, templates/, examples/, packages/)
- Migration guide: https://payloadcms.com/docs/beta/migration-guide/v4
- Versioning policy: https://github.com/payloadcms/payload/blob/v4.0.0-beta.11/docs/migration-guide/versioning.mdx
- Blog: https://payloadcms.com/posts/blog/payload-4-beta-redesigned-admin-tanstack-mcp , https://payloadcms.com/posts/blog/payload-40-admin-ui-redesign-tanstack-mcp-and-more
- Discussions: https://github.com/payloadcms/payload/discussions/18614
- Issues cited by number: https://github.com/payloadcms/payload/issues/<number>
