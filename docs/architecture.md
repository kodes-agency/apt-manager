# Architecture

Status: agreed direction for v1, 2026-11-22, revised after the doc review the same day and brought in line with the code on 2026-12-09 (the architecture fixes: sections 4, 6, 7, 8, 9 and 10). Scope: the
owner's two apartments A10 and A11 (Elegance Expo, Sofia). Tables, states and settings defaults:
[data-model.md](data-model.md). Research: [research/](research/). The earlier SaaS plan is
archived in [archive/saas-plan-2026-11-21/](archive/saas-plan-2026-11-21/).

> **Hosting changed on 2026-12-07 ([decision 78](decisions.md#hosting-change-2026-12-07)).** The app runs on
> Railway (Node service, Postgres, EU region), with Better Auth for the admin. This document now describes that
> stack: sections 1 to 6, 8 and 10 were rewritten from Cloudflare Workers, and sections 7.2, 7.3, 7.5, 7.6 and 9
> were brought up to date with decisions 77–102. Built so far: the skeleton from P0.4 parts 1–4 (app, Postgres,
> owner login, CSRF, 5-minute jobs, service worker), the phase 1.1 foundation (module schemas and pure rules,
> `src/shared/`, field encryption, the per-request CSP nonce, import rules; decisions 103–119) and the flows and
> adapters on top of it: Beds24 sync and link write-back, check-in, door codes and the reconciler, ЕСТИ export,
> alerts with Telegram and a Resend or SES email notifier, the daily purge, the composition root (`src/container.ts`), and
> the guest and owner screens built so far (sections 4 and 7), including the live document scanner on the check-in page.
> The code is on GitHub (public) and CI runs on every push to `master` and every pull request; Railway deploys `master` once CI is green (section 8).
> Guide photos use separate private EU buckets on staging and production (section 7.7).
> Guide videos and attachments on problem reports remain future work.

**Assumption** marks a choice not yet confirmed by the owner or a test. Uncertain outside facts
are in [Open questions](#11-open-questions).

## 1. Principles

1. **One app, one service**: guest pages, admin, webhooks and scheduled jobs run in one Node process on Railway.
2. **Beds24 is the hub.** The app reads bookings and writes back one thing: the guest link.
3. **Converge, don't chain.** Jobs compare what should be true with what is true and fix the
   difference. Nothing depends on a single webhook or SwitchBot reply arriving, and a failed step
   is never recorded as done.
4. **Rules are pure TypeScript** with tests. Vendor code sits behind small interfaces (ports, section 5).
5. **Light seams only**: no organizations, roles or plans; apartments are rows, not constants.
6. **Collect only what the law needs**: no email, phone, document photos or surveys. Airbnb's
   rules for bookings from 2026-11-20 apply to every channel.

## 2. Stack

| Concern | Choice | Notes |
|---|---|---|
| Framework | TanStack Start 1.x (React, TypeScript) | Exact versions pinned |
| Hosting | Railway: project `apt-manager`, environment `production`, region `europe-west4` (Netherlands). Service `web` is TanStack Start built for Node (Nitro), built by Railpack on Node 24 (`.node-version`, `engines` in `package.json`) with pnpm pinned in `packageManager`; one replica, always on | Decision 78. Start `pnpm start`; health check `/healthz` (200 when the configuration is valid and Postgres answers; 503 `config invalid` or `database unreachable` otherwise). Service settings live in Railway, not in the repository: `railway.json` is no longer read. The ones the app depends on are listed in [the runbook](runbook.md#deploy-settings-that-live-only-in-railway) |
| Database | Railway Postgres 18 with a volume, same project and region; the app reaches it over the private network (`DATABASE_URL`) | `src/platform/env.ts` refuses a database URL that is not local, not Railway-private and without an encrypting `sslmode` |
| Files | Private Railway EU buckets for guide photos. The server uses `sharp` for WebP and thumbnails. | Uploads and downloads pass through the app. The bucket has no public URLs. |
| Database access | Drizzle (`drizzle-orm/node-postgres`, exact version pinned) over a `pg` pool (`src/platform/db/client.ts`); multi-row writes in a real `db.transaction()`. The pool sets `statement_timeout` 30 s, `query_timeout` 45 s, `idle_in_transaction_session_timeout` 60 s (the longest legitimate idle stretch is the Beds24 link write under the stay's lock, about 10 s), TCP keep-alive and `application_name`, and logs a connection that drops (`db_connection_lost`, `db_idle_connection_lost`) instead of crashing; no global `lock_timeout` (flows set their own, section 7) | Postgres has real transactions, so the D1 batch workaround is gone. Tables live next to their module (section 4) |
| Migrations | `pnpm db:generate` (`drizzle-kit generate`, a dev dependency) writes SQL committed in `drizzle/`; `pnpm db:migrate` (`scripts/migrate.mjs`, plain JavaScript on `drizzle-orm` and `pg`, so it needs no dev dependency) runs as Railway's **pre-deploy command**, with a 10 s `lock_timeout` | A failed migration stops the deploy, and the old container keeps serving. The expand/contract rule is in [section 8](#8-environments-secrets-ci) |
| Scheduled work | croner 10 in the web service (UTC), started by a Nitro plugin, each run behind a Postgres lease in `job_lease` and under a deadline (P0.4 check 3, done; section 7) | `src/flows/scheduled/schedules.ts` lists each cron and its flows; `cadence.ts` holds the 5-minute cadence |
| Admin login | Better Auth in the app: one owner account, passkey first, authenticator app (TOTP) backup, sign-up closed (decision 78) | [Section 9](#9-security) |
| Alerts | Telegram Bot API for urgent alerts, Resend or Amazon SES for email through the `Notifier` port, and an HTTPS monitor or CloudWatch for job health | The notifiers are built; the monitor account and the live bot are set up in P0.4 checks 8 and 13 |
| Validation | Zod at every boundary | Forms, server functions, webhooks, vendor replies, settings |
| Document scan | Live guided in-page scanner reading only the MRZ code lines (tesseract.js + Doubango `mrz.traineddata` + `mrz` parser; decision 77) | On the phone, lazy-loaded. The read rate is measured by `pnpm bench:mrz` (section 10) |
| Offline | Hand-written service worker (`public/sw.js`, P0.4 check 10); an IndexedDB outbox (`src/pwa/problem-outbox.ts`) keeps problem reports sent without a connection; the other guest saves need one | `vite-plugin-pwa` does not build with TanStack Start today. Saves allowlisted guest pages only (network first; the saved copy with no connection, a 5xx, a 429 or no answer within 4 s; a 403, 404 or 410 deletes it, a 429 never does; check-in pages are never saved; a stay's saved pages are pruned together, 30 days after the last refresh of any of them from the network, by an explicit `x-saved-at` stamp) and built files (cache first); the manifest and favicons every page head names are saved with each page and served from the saved copy first, refreshed in the background (Safari holds a page's load until its manifest arrives); byte-range requests untouched. Guest pages call `saveForOffline()` so the first visit is kept too; the access page saves itself again, marked fresh, when a door code or the backup code appears while it is open, and the worker then replaces a copy it saved in the last 60 s. After check-in the home page also sends the whole stay's page list (home, access, report while open, every guide the stay sees; `-guest/stay-pages.ts`, at most 30), and the worker fetches the listed pages of the sender's own stay one at a time with the built files each names, skips a copy younger than 15 minutes (access) or 12 hours (the rest), stops at a 429, 5xx or lost connection without deleting anything, and deletes saved guides the list no longer names (decision 169). Admin pages, auth answers and server function results carry `Cache-Control: no-store` |
| Field encryption and tokens | AES-256-GCM (`node:crypto`, synchronous) with a key ring (`DATA_KEY_V1`, optional `DATA_KEY_V2`…`V9`, `DATA_KEY_CURRENT`); SHA-256 token hashes as lower-case hex (`src/platform/crypto/`) | [Section 9](#9-security) |
| Import rules | dependency-cruiser, `pnpm lint:deps` (`.dependency-cruiser.cjs`), backed by Start's import protection in the build | [Section 6](#6-import-rules) |
| Tests | Vitest (unit, and `*.db.test.ts` against a local Postgres), an HTTP end-to-end suite on the production build, Playwright for browser pieces, axe | [Section 10](#10-testing-strategy). CI (`.github/workflows/ci.yml`, P0.4 check 11) runs once per commit on pushes to `master` and on pull requests; docs-only commits skip it. Contract suites replay vendor exchanges against the fakes and the real adapters (section 10) |

## 3. System overview

```text
  Guest's phone                     Owner's phone / laptop            Beds24 (hub)
  <domain>/s/<token>                <domain>/admin
       │                                 │                                  │  ▲
       │                          Better Auth login                webhook    │  │ GET bookings
       │                          (passkey, then TOTP)             (V2 POST)  │  │ POST GUESTLINK
       │                                 │                                  ▼  │
  ┌────▼─────────────────────────────────▼──────────────────────────────────▼──┴─────────┐
  │ ONE Railway service `web` (TanStack Start on Node, built with Nitro)                 │
  │  HTTP:     guest routes /s/$token/*   admin routes /admin/*   /webhooks/beds24       │
  │            /healthz   /api/auth/* (Better Auth, allowlisted)                         │
  │            server functions /_serverFn/* (guest-token or admin-session middleware)   │
  │  croner:   */5 codes, alerts, link write-back · */15 Beds24 pull · daily jobs        │
  │                                                                                      │
  │  routes ─► flows ─► modules (stays, check-in, access, registration, guides, ...)     │
  │                        ▲ ports                                                       │
  │  integrations: beds24 · switchbot · esti-csv · telegram · resend · bucket            │
  └──────┬─────────────────────┬─────────────────────┬─────────────────────┬─────────────┘
         │                     │                     │                     │
     Railway Postgres      Railway bucket        SwitchBot API         Telegram, Resend,
     (europe-west4)        (EU, planned)         keypads A10, A11      job monitor ping
     stays, guests (enc),  guide media,          (through the Hub)     (planned)
     codes (enc), ЕСТИ     problem photos

  Beds24 delivers the link in the booking chat via the message API or a provider template.
  The owner downloads the ЕСТИ CSV from admin and uploads it in the ЕСТИ portal.
```

Production uses one custom domain for guest invitations and owner alerts. The two origins can be configured
independently. Better Auth protects `/admin` on the owner site. During a domain move, `PREVIOUS_ADMIN_ORIGIN`
lets the old host redirect owner page reads to the current site. The destination comes from `BETTER_AUTH_URL`.
Only recognised owner paths survive sign-in. Credentials, guest links, webhooks and server functions stay on
their original request paths. Passkeys belong to a host, so the owner registers a new passkey after the move.

## 4. Folder layout

One package, organised by business area. Route file names follow TanStack Router conventions;
check exact names when scaffolding. The tree shows the layout; files marked *(built)* exist today, and
the rest is planned.

```text
apt-manager/
├── src/
│   ├── start.ts                  (built) Global middleware: `Server-Timing` (outermost), a request id (`x-request-id`), createCsrfMiddleware(), security headers, a fresh CSP nonce per request, generic server function errors
│   ├── router.tsx                (built) Router setup
│   ├── container.ts              (built) Composition root: builds the real adapters from env, and none for an integration without its variables (`container-config.ts`
│   │                             reads and checks the settings it needs). There is no server.ts:
│   │                             Nitro is the server entry, and a Nitro plugin starts the scheduled jobs
│   ├── routes/                   File routes. Thin: validate, call a flow or module, render
│   │   ├── __root.tsx            HTML shell, fonts, theme
│   │   ├── index.tsx             (built) Public landing: "open the link from your booking chat"
│   │   ├── licences.tsx          (built) Open-source notices of what the guest bundle ships (tesseract.js, Doubango, the fonts and the small libraries; the texts are in `public/notices/` and `public/ocr/`)
│   │   ├── offline-check.tsx     (built) Page the offline checks use to test the service worker
│   │   ├── admin_.ui.tsx         (built) Design-system gallery at /admin/ui (its parts are in `-ui-gallery/`)
│   │   ├── healthz.ts            (built) Railway health check: 200 `ok`, or 503 `config invalid` / `database unreachable` (`src/server/health-work.ts`)
│   │   ├── api/auth/$.ts         (built) Better Auth endpoints, only those in platform/auth/http-allowlist.ts
│   │   ├── s.$token/             Guest app, one stay per link (page parts in `-check-in/` and `-guest/`)
│   │   │   ├── route.tsx         (built) Resolves the token; layout, language switch, navigation
│   │   │   ├── index.tsx         (built) Home: departure card on check-out day (decision 167). after check-in it asks the
│   │   │   │                     phone to save the whole stay for offline use (`-guest/stay-pages.ts`, decision 169)
│   │   │   ├── check-in.tsx      (built) Guests (lead guest first, others added later), house rules, privacy notice, the live document scan (`-check-in/scanner/`)
│   │   │   ├── access.tsx        (built) Door code, "code not working?" with night contact number, lockbox fallback, entrance instructions
│   │   │   ├── guides.$slug.tsx  (built) One guide in the welcome-book design, saved for offline. The guides open at
│   │   │   │                     this stage are listed on the home page and linked from the access page, so there is no
│   │   │   │                     guides index page
│   │   │   ├── report.tsx        (built) Report a problem (no photo yet): category tiles, text, send; this stay's
│   │   │   │                     reports; the phone's waiting outbox (`-guest/ReportPage.tsx`, `report-outbox.ts`)
│   │   │   └── photos.$slug.$photoId.ts  Guest photo endpoint with link, guide and membership checks
│   │   ├── admin/                Owner app (path /admin; sign-in at admin_.login.tsx)
│   │   │   ├── route.tsx         (built) Layout; requires a Better Auth session; job health in the header (phase 1)
│   │   │   ├── index.tsx         (built) Upcoming stays with status chips and "needs attention"
│   │   │   ├── security.tsx      (built) Owner security: passkeys, authenticator app
│   │   │   ├── stays.$stayId.tsx (built) Stay detail: guests (enter, edit), link (resend, replace), codes,
│   │   │   │                     release access, revoke now, new door code, erase guest data now, did not arrive,
│   │   │   │                     left early, time override
│   │   │   ├── guides.index.tsx  (built) Guide library by category, with apartment, stage, status; "New guide"
│   │   │   ├── guides.$guideId.tsx  (built) Details, blocks (add, edit, move up/down, delete), EN/BG preview drawn by
│   │   │   │                     the guest components, publish/unpublish, delete (`-guides/`)
│   │   │   ├── esti.tsx          (built) Pending rows, export, mark submitted, corrections due
│   │   │   ├── problems.tsx      (built) Problem reports: open first, then resolved; "Read the message"
│   │   │   │                     (audited), resolve with an optional note (`-ops/ProblemCard.tsx`)
│   │   │   ├── alerts.tsx        (built) Open alerts
│   │   │   ├── settings.tsx      (built) Lockbox code, access points and instructions, house rules, ЕСТИ ids
│   │   │   │                     and prices, connections, retention, times, cut-over date
│   │   ├── api/guide-photos.$guideId.ts   Owner photo upload and preview
│   │   ├── -guides/              (built) The guest guide components (GuideView, blocks, home shelf, access links,
│   │   │                         EN/BG messages), shared by the guest page and the admin preview
│   │   └── webhooks/
│   │       └── beds24.ts         (built) Server route: Beds24 booking webhook
│   ├── server/                   (built) Server functions the pages call (decision 122): guest/ (opens the link first) and
│   │                             admin/ (adminAuth first); validate, call one flow, return a plain view object. Each
│   │                             screen area is a `<x>.ts` wrapper plus a `<x>-work.ts` body. `guest/function-ids.ts`
│   │                             freezes the guest function ids (decision 141); `health-work.ts` answers `/healthz`
│   ├── flows/                    (built) Use cases spanning modules, one file each (section 7): apply-booking,
│   │                             pull-bookings, write-back-links, submit-check-in, release-access,
│   │                             reconcile-access, send-code-message, new-door-code, export-esti,
│   │                             run-alert-checks, raise-alerts, deliver-alerts, purge-expired, erase-guest-data,
│   │                             resolve-alert, lockbox-change-alerts, send-test-alert, esti-due-rule (a NEW row goes in
│   │                             a file from its arrival day; assumption, [data-model.md](data-model.md) open question 17), beds24-owner-alerts (incl. near-stay-changed, raised from apply-booking's
│   │                             result), and the admin and guest loaders; scheduled/ lists each cron with its flows and
│   │                             starts them (5-minute, pull and daily jobs, Nitro plugin; `run-now.ts` runs the door-code reconcile and the alert delivery at once after a guest action, under the 5-minute job's lease; `cadence.ts` holds `FREQUENT_JOB_MINUTES`, from which the cron, the job watch and the owner messages that say "5-minute run" are built). `*-support.ts` files hold what several flows share (`check-in-support`, `access-support`, `link-support`). `v1-scorecard` is the read-only query behind `pnpm scorecard`. `report-problem` (guest
│   │                             report + its urgent alert, one transaction) and `problem-admin` (list, audited read, resolve).
│   │                             `guest-guides` (the stage of a stay, the guides open at it, one guide by its address)
│   ├── modules/                  Business areas; each has two doors, `index.ts` (pure) and `index.server.ts` (repo queries), and
│   │                             nothing else is importable (section 6). Each area owns its tables in
│   │                             <area>/schema.ts (built for all areas listed here that have tables). Built:
│   │                             index.ts, index.server.ts, model/ (pure rules, with `model/code-lists.ts`: the `as const`
│   │                             status and kind lists that `schema.ts` imports for its CHECKs), schema.ts and repo.ts in access, alerts, audit,
│   │                             check-in, guest-links, guides, problems, registration and stays (stays also has
│   │                             repo-writes.ts), and settings (no model/ split of its repo).
│   │                             mrz has an `index.ts` only (browser code). Media has a port and a repository
│   │   ├── stays/                Stays from Beds24 bookings, room mapping, stay phase; BookingSource port
│   │   ├── guest-links/          Token create, replace, resolve, expire, hold
│   │   ├── check-in/             Form schema, required fields per citizenship group, house-rules
│   │   │                         acceptance, privacy confirmation, guest edits
│   │   ├── mrz/                  Browser only. Built so far: the pure rules (parse, map to suggestions, Cyrillic
│   │   │                         names, date of issue from the expiry for Bulgarian documents) and the browser parts
│   │   │                         (camera, scan loop, OCR wrapper, reader). `loadLiveScanner()` in `index.ts` imports
│   │   │                         them only when the guest taps Scan
│   │   ├── registration/         ЕСТИ rows (NEW/UPD/DEL), batches, corrections due; RegistrationChannel port
│   │   ├── access/               Access points, grants, PINs, timing, reconciler; AccessProvider port
│   │   ├── guides/               (built) Guides and blocks: EN/BG block schemas, link safety, slugs, the stage rule
│   │   │                         (model/), audited writes (repo.ts). The renderers are in routes/-guides
│   │   ├── problems/             Problem reports
│   │   ├── alerts/               Alert kinds, dedupe, delivery, job health; Notifier port; `model/owner-actions.ts` decides which buttons an alert gets
│   │   ├── media/                GuidePhotos port, limits, private object keys and media records
│   │   ├── settings/             Typed settings with Zod schemas and defaults
│   │   └── audit/                Append-only audit log
│   ├── integrations/             Adapters at external seams; vendor code lives only here
│   │   ├── beds24/               BookingSource: token cache, GET /bookings, POST info item, webhook parse and the
│   │   │                         recorder of the phase 0 webhook table (`record-webhook.ts`, given to the route as
│   │   │                         `AppServices.webhookRecorder`); GuestMessenger (`send-guest-message.ts`, the door code
│   │   │                         in the platform chat, decision 94; mechanism tested in P0.2)
│   │   ├── switchbot/            AccessProvider: request signing, createKey, deleteKey, keyList, status
│   │   ├── esti-csv/             (built) RegistrationChannel: ЕСТИ CSV writer
│   │   ├── telegram/             (built) Notifier for urgent alerts
│   │   ├── resend/               (built) Resend email notifier
│   │   ├── aws/                  (built) SES email and an optional CloudWatch job metric
│   │   ├── healthcheck/          (built) Pings the external job monitor
│   │   ├── bucket/               S3 signing for the private Railway bucket, resizing and thumbnails with sharp
│   │   └── fakes/                In-memory version of the access provider, booking source, guest messenger and notifier, for tests only (`no-fakes-in-app-code`); locally an unset integration is simply left out
│   ├── platform/                 Shared plumbing for the Node service, no business rules
│   │   ├── env.ts                (built) Typed environment variables, parsed once at first use; names the bad variables, never their values. The only reader of `process.env` besides the few files in `env-only-at-the-edges`
│   │   ├── db/                   (built) Drizzle client over a pg pool, transaction helper, bounded lock waits (`lock-timeout.ts`), `readEnum` (narrows a stored string to its code list), Better Auth tables (auth-schema.ts), job lease table (schema.ts), shared column helpers (`updated_at` is stamped by the schema), `reset-database.test-support.ts`
│   │   ├── crypto/               (built) Field encryption with the key ring (AES-256-GCM, versioned `v<n>.<iv>.<ciphertext>`), key derivation and the row-hash key (HKDF), token hashing, constant-time compare
│   │   ├── auth/                 (built) Better Auth instance, adminAuth middleware (owner session + second factor), owner set-up, /api/auth allowlist
│   │   ├── csrf.ts, security-headers.ts, csp.ts   (built) Rules used by start.ts and vite.config.ts; csp.ts builds each page's Content-Security-Policy
│   │   ├── server-fn-errors.ts   (built) Global server function middleware: logs an unexpected error without its message and sends the browser a generic one
│   │   ├── rate-limit.ts         (built) In-memory failure counter per client address (decision 121)
│   │   ├── http.ts               fetch with timeout, retry, redacted logging
│   │   ├── log.ts                (built) Structured logger with redaction (no console.log in app code); every line carries `requestId` or `runId` from an AsyncLocalStorage context, and errors log `errorName` and a short stack
│   │   ├── request-id.ts, server-timing.ts, process-crash.ts   (built) The request id, the `Server-Timing` header and the `process_crash` log line (section 7)
│   │   ├── state/                (built) `integration_state` store and `keys.ts`, the registry of every key in it
│   │   └── jobs/                 (built) Scheduler (croner, the only place it is imported), runJob with its deadline and the Postgres job lease, so overlapping runs skip
│   ├── shared/                   (built) Pure helpers, no imports from the rest of src: `result.ts` (Result), `ids.ts`
│   │                             (row id patterns, stay short id), `sofia-time.ts`, `age.ts`, `countries.ts`, `egn.ts`,
│   │                             `esti-limits.ts` (ЕСТИ field limits, formula-start check), `locale.ts` (the guest
│   │                             language), `cadence.ts` (job cadence words both pages and flows use)
│   ├── ui/                       (built) Design system: tokens, fonts, components, the EN/BG message helper
│   │                             (i18n.ts: one typed catalogue per page; pickLocale lives in src/shared/locale.ts so the
│   │                             server picks the same language), Sofia date formatting. Presentation
│   │                             only: imports no routes, flows, modules or platform. Gallery at /admin/ui
│   └── pwa/                      (built) saveForOffline (registers the worker, saves the page) and saveStayForOffline
│                                 (the stay's page list after check-in); the problem-report
│                                 outbox (`problem-outbox.ts` rules, `problem-outbox-idb.ts` IndexedDB store)
├── public/
│   ├── sw.js                     The service worker, plain JavaScript served as-is
│   ├── ocr/                      (built) Self-hosted tesseract worker, core and mrz.traineddata in versioned folders
│   │                             (`tesseract-7.0.0/`, `mrz-1e7adfe/`), served with an immutable cache header (`vite.config.ts`)
│   ├── notices/                  (built) Licence texts of the libraries the scanner and fonts ship, linked from /licences
│   ├── manifest.webmanifest      (built) Web app manifest: name, standalone, Keycard colours, icons; no start_url, scope or
│   │                             id, so the phone opens the page that was added, token included (decision 169)
│   └── icons/                    (built) Favicons (SVG, 32 PNG), 192 and 512 icons, a maskable 512 and the 180 apple-touch
│                                 icon, drawn by `scripts/icons.ts` and rendered by `scripts/make-icons.ts`; the paths are in
│                                 `src/shared/app-icons.ts`, linked from every page head (`__root.tsx`)
├── drizzle/                      Generated SQL migrations (committed), applied by `pnpm db:migrate`
├── test/
│   ├── contracts/                (built) One contract suite per port (access provider, booking source, guest messenger, notifier), run over the fake and the real adapter (section 10)
│   ├── db/                       (built) Schema tests against a throwaway Postgres (`pnpm test:db`)
│   ├── e2e/                      (built) HTTP and browser tests against the production build: admin login, offline pages,
│   │                             CSP headers (later: guest path, screenshots, axe)
│   ├── support/                  (built) test-database.ts (throwaway Postgres), global setups, cookie jar, TOTP helper, `server-fn-scan.ts` (finds every server function and server route), `replay-fetch.ts` and `exchange.ts` (replay of vendor exchanges), `failure-artifacts.ts` (screenshots and traces of a failed browser test)
│   └── fixtures/                 Vendor exchanges for the contract suites (handwritten, and `recorded/` overrides), public MRZ specimen images (`specimens/`)
├── scripts/                      (built) migrate.mjs (`pnpm db:migrate`), create-owner.ts (`pnpm owner:create`), seed-dev.ts (`pnpm seed:dev`), revoke-sessions.ts, print-row-hash-key.ts,
│                                 check-constraints.sql, check-migrations.mjs, check-bundle-size.mjs, bench-mrz.ts (+ `mrz-bench/`), scorecard.ts,
│                                 make-icons.ts (dev only: the icons and manifest, `pnpm tsx scripts/make-icons.ts`),
│                                 record-<vendor>.ts (+ `record/`); later beds24-setup (invite code → refresh token)
├── spikes/                       Not in git. Local throwaway experiments (the Beds24 script) may sit here; the MRZ scanner spike is deleted
│                                 and lives in git history, `pnpm bench:mrz` replaces it. Not deployed, not checked by lint:deps
├── .github/workflows/ci.yml      (built) CI: checks and build, migration checks, database tests, end-to-end tests (section 8); `.github/actions/setup` is the shared set-up, `.github/dependabot.yml` the weekly updates
├── .dependency-cruiser.cjs       (built) Import rules from section 6
├── .railwayignore                What `railway up` leaves out of the upload (spikes, docs, secrets)
├── vite.config.ts                TanStack Start + Nitro (Node build); registers the scheduler plugin
├── drizzle.config.ts
├── vitest.config.ts, vitest.db.config.ts, vitest.e2e.config.ts   Unit, database and end-to-end runs
├── tsconfig.json, tsconfig.sw.json   The app, and a separate check of `public/sw.js`
├── README.md, CLAUDE.md          Set-up and commands; the short rules for agents and new contributors
└── package.json
```

Real document photos used to test the scanner never enter the repository; only public specimen
images do.

**Inside one module** (example: `modules/access/`):

| Path | Holds |
|---|---|
| `index.ts` | The pure door: types, code lists, rules and the port interfaces. Safe to load in the browser. It imports no `schema.ts`, `repo.ts`, `*.server.ts`, database client, Drizzle or Node built-in (rules `pure-module-files-not-to-node-builtins`, `pure-module-files-not-to-server-code` and `pure-door-stays-pure`) |
| `index.server.ts` | The server door: the repo functions and anything else that touches the database. Start's import protection refuses a `*.server.*` file in the browser build |
| `model/` | Types and pure rules: `grant-state.ts`, `timing.ts`, `pin.ts`, `desired.ts`, `diff.ts`. No I/O; the time is passed in. Other modules keep theirs here too (`stays/model/apply.ts`, `check-in/model/required-fields.ts`). `model/code-lists.ts` holds the module's `as const` lists (statuses, kinds, reasons) and their types, once; `schema.ts` imports them for its CHECK constraints (decision 140) |
| `provider.ts` | The `AccessProvider` interface (the external seam) |
| `repo.ts` | Postgres queries for this area (Drizzle). Concrete, not an interface; exported from `index.server.ts` so flows use it through the module door (decisions 117 and 140); tested against a local Postgres (`*.db.test.ts`). A big repo splits by reads and writes (`stays/repo.ts`, `repo-writes.ts`) |
| `schema.ts` | Drizzle tables owned by this area. May import another module's `schema.ts` (foreign keys), nothing else of it. `drizzle.config.ts` makes `drizzle-kit` read every `src/modules/*/schema.ts` |
| `server.ts`, `components/` | Not used (decision 122): server functions live in `src/server/guest` and `src/server/admin`, and page components in the route folders (`-check-in/`, `-stay/`, `-ops/`) and `src/ui` |
| `*.test.ts` | Tests next to the code |

Two pure doors reach `node:crypto` on purpose and so are for server code and tests only: registration (the row hash
is an HMAC) and guest-links (issuing a link draws and hashes its token). They are listed in `DOORS_ALLOWED_A_BUILTIN`
in `.dependency-cruiser.cjs`, and pages may not import them, just as pages may not import an `index.server.ts`.

Flows receive adapters as arguments from `container.ts`, so tests pass fakes. Adapters never
throw across the seam; they return a `Result` with a typed error.

**File conventions** (the flow and server layers):

- **A flow owns the transaction and the audit row.** A flow opens the `db.transaction()`, calls repos with the
  transaction, and writes the audit row inside it, so a change and its audit entry commit or roll back together.
  Repos and modules never open a transaction for a use case and never decide that something is worth auditing.
- **`<x>.ts` plus `<x>-work.ts` in `src/server/`.** The `<x>.ts` file holds the `createServerFn` wrappers (guard, validator,
  one call); `<x>-work.ts` holds the body as plain exported functions that take `AppServices` and the parsed input, so a
  `*.db.test.ts` calls it without HTTP. Only the wrapper files may call `getServices()` (rule
  `composition-root-only-at-the-edges`); the server function files are the ones named in `SERVER_FN_FILES` in `.dependency-cruiser.cjs`, and the plain helpers beside them
  take services as arguments too. A new file in `src/server/` is not an edge, and no page may import it, until it is added to that list. Start's import protection keeps `*-work.*` out of the browser bundle.
- **`<x>-support.ts` in `src/flows/`.** Code that two or more flows share (a lock, a gate, a validation context, the
  completion rule) and that is not a use case itself. It has no entry point of its own: nothing calls it from a route,
  a server function or a job.
- **`*.test-support.ts`.** Test builders and fixtures, importable by tests only (rule `no-test-support-in-app-code`).
- **Server function placement.** Every `createServerFn` lives in `src/server/admin/` (admin session guard) or
  `src/server/guest/` (opens the guest link first), as `export const name = createServerFn(...)`. A function anywhere
  else must be listed in `PUBLIC_SERVER_FNS` in `test/support/server-fn-scan.ts` with a reason (today only
  `getOwnerStatus`). Server routes that answer plain HTTP are listed in `HANDLER_ROUTES` in the same file, again with a
  reason (the Beds24 webhook, `/api/auth/*`, `/healthz`). `src/server/server-fn-guards.test.ts` reads the source and
  fails on an unguarded, unplaced or unlisted one; `test/e2e/server-fn-guards-all.e2e.test.ts` calls every function over
  HTTP without a session or with a bogus link.
- **Frozen guest function ids.** `src/server/guest/function-ids.ts` pins the id of every guest server function, because
  phones keep queued problem reports and replay them to the id they knew. Moving or renaming a guest function means
  changing its key and keeping its id; a validator only adds optional fields (decision 141).
- **Owner actions on a page** go through `useAdminAction` (`src/routes/admin/-shared/use-admin-action.ts`). The action stays
  busy until the page has reloaded, so its button cannot be pressed again on stale data. A caller asks for the reload with
  `refresh: true` and does not invalidate the router inside the call. If the reload fails, the success text stays and
  adds "reload it to see the change".
- **Code lists** live once in `model/code-lists.ts` of their module; a page that needs one imports it from the module's
  `index.ts`, never copies it (the redesign still has a few copies to remove).
- **Enum columns** are read back with `readEnum` (`platform/db/read-enum.ts`), which narrows a stored string to its list or
  fails loudly, instead of a cast.

## 5. Interfaces at external seams

Only things with outside I/O get an interface. Each lives in the module that uses it. Every port but `MediaStore` is built; the sketches show their shape, and the TypeScript
in each module is the truth.

```ts
// modules/stays/booking-source.ts — Beds24 now
interface BookingSource {
  listChanged(q: { modifiedSince: Date; departureFrom: string }): Promise<Result<BookingSnapshot[], SourceError>>
  getBooking(bookingId: number): Promise<Result<BookingSnapshot | null, SourceError>> // also used by "resend link"
  parseWebhook(request: Request): Promise<Result<BookingSnapshot, WebhookError>> // checks the secret header
  writeGuestLink(b: { bookingId: number; infoItemId: number | null; url: string }): Promise<Result<{ infoItemId: number }, SourceError>>
}
type BookingSnapshot = {
  bookingId: number; masterId: number | null; propertyId: number; roomId: number
  status: 'confirmed' | 'new' | 'request' | 'inquiry' | 'black' | 'cancelled'
  subStatus: string | null                                    // e.g. 'noShow'
  arrival: string; departure: string                          // YYYY-MM-DD
  numAdult: number; numChild: number; leadName: string | null
  channel: 'airbnb' | 'booking' | 'vrbo' | 'direct' | 'other' // from apiSourceId
  otaReference: string | null                                 // apiReference
  modifiedAt: Date; guestLinkItem: { id: number; text: string } | null
}
// No price: the ЕСТИ night price comes from settings (assumption; product spec question 8).

// modules/access/provider.ts — SwitchBot now. Lockbox and instructions need no API.
interface AccessProvider {
  listCodes(): Promise<Result<Map<DeviceId, ProviderCode[]>, ProviderError>> // one GET /v1.1/devices
  createCode(d: DeviceId, c: { name: string; pin: string; startsAt: Date; endsAt: Date }): Promise<Result<void, ProviderError>>
  deleteCode(d: DeviceId, providerCodeId: string): Promise<Result<void, ProviderError>>
  getBattery(d: DeviceId): Promise<Result<number | null, ProviderError>>    // daily check; null if not reported
}
type ProviderCode = { id: string; name: string; status: 'normal' | 'expired'; pin: string | null }
type ProviderError = { kind: 'hub_offline' | 'device_offline' | 'device_not_found' | 'unauthorized' | 'rate_limited' | 'network' | 'unknown'; detail: string }

// modules/registration/channel.ts — ЕСТИ CSV now, RegiX later
interface RegistrationChannel {
  readonly mode: 'manual_file'
  deliver(batch: RegistrationBatchInput): Promise<Result<{ filename: string; body: string }, ChannelError>>
}
// RegiX later adds an 'automatic' mode with a receipt result; not built until that work starts.

// modules/access/guest-messenger.ts — Beds24 now (the door code in the platform chat, decision 94)
interface GuestMessenger {
  sendGuestMessage(m: { bookingId: number; text: string }): Promise<Result<void, GuestMessengerError>>
}
// The text holds the door code: adapters never log it or put it into an error, and never retry a send whose outcome is
// unknown (the flow decides; a crash between send and record can repeat the message once).

// modules/alerts/notifier.ts — Telegram and email
interface Notifier {
  readonly channel: 'telegram' | 'email'
  send(m: { title: string; text: string; urgency: 'urgent' | 'normal'; adminUrl?: string; idempotencyKey?: string }): Promise<Result<void, NotifyError>>
}
// idempotencyKey is `<alertId>:<channel>:<attemptNo>`; the Resend adapter sends it as its idempotency header.
// title and text never hold names, ID data, PINs or report text (tested).

// modules/media/index.ts, implemented by integrations/bucket
interface GuidePhotos {
  prepare(jpeg: Uint8Array): Promise<PhotoResult<GuidePhoto>>
  thumbnail(webp: Uint8Array): Promise<PhotoResult<Uint8Array>>
  put(key: string, bytes: Uint8Array): Promise<PhotoResult<void>>
  get(key: string): Promise<PhotoResult<Uint8Array>>
  remove(key: string): Promise<PhotoResult<void>>
}
```

Only the server holds storage credentials. It signs requests to the configured virtual host,
refuses redirects and bounds the response body and request time. Uploaded photos reach the
guest through the checked app route in section 7.7. Video remains planned.

## 6. Import rules

Layers: `routes/` → `server/` → `flows/` → `modules/*` (through their two doors) → `platform/`, `shared/`.
`routes/` and `ui/` are the pages: they call `server/` functions and take rules and types from a module's `index.ts`.
`integrations/` implement module ports and sit beside `flows/`; they are wired in `container.ts`. `src/start.ts` and
`vite.config.ts` use `platform/`. `ui/` is presentation only (it may use `shared/`).

`pnpm lint:deps` runs dependency-cruiser (`.dependency-cruiser.cjs`) over `src/`, with the `#/*` alias resolved
from `tsconfig.json`. Type-only imports count. `node_modules` packages are recorded (so the rules on `croner` and the
scanner libraries can see an import of them) but not scanned; `.output` and the generated route tree are not checked.
`ci.yml` runs it. Test files (`*.test.ts`, `*.test-support.ts`) may reach anything to set up a case. Every rule has
its reason in a `comment` in the config. These 31 rules are errors:

| Rule | What it stops |
|---|---|
| `no-circular` | Import cycles |
| `modules-only-through-their-doors` | Code outside `src/modules/<x>/` importing anything in it except its two doors, `index.ts` and `index.server.ts` |
| `modules-not-into-other-modules-internals` | A module reaching into another module's files; it goes through that module's doors |
| `module-schema-only-to-foreign-schema` | The one agreed exception: a module's `schema.ts` may import another module's `schema.ts` (foreign keys), and nothing else of it |
| `pure-module-files-not-to-server-code` | A pure module file importing server code: a `schema.ts`, a `repo.ts` or `repo-writes.ts`, a `*.server.ts` file, one of the server helpers beside them (`apartments.ts`, `ignored-bookings.ts`, `point-admin.ts`, `pin-random.ts`), `platform/db`, Drizzle or `pg`. Pure means every module file except those server files: `index.ts`, `model/`, the port files the doors re-export (`provider.ts`, `guest-messenger.ts`, `notifier.ts`, `channel.ts`, `booking-source.ts`) and the mrz files |
| `pure-module-files-not-to-node-builtins` | A pure module file importing a Node built-in (`node:crypto`, `node:fs`, …). In the browser build Vite stubs a built-in with only a warning, so the page would break when it runs. The registration row hash (an HMAC) is the one listed exception; the registration door is for server code and tests. `pure-door-stays-pure` counts built-ins as server code too |
| `pure-door-stays-pure` | A pure `index.ts` of any module that reaches server code (a schema, a repo, a `*.server.ts` file, the database client or Drizzle) through any chain of imports |
| `pure-door-loads-no-node-builtins` | The same check, all the way down, for Node built-ins. The doors in `DOORS_ALLOWED_A_BUILTIN` (registration, guest-links) are the exceptions; they are for server code and tests |
| `pages-not-to-module-server-doors` | A page (`routes/`, `ui/`, `pwa/`) importing a module's `index.server.ts` (Start's import protection refuses it in the browser build anyway), or one of the doors in `DOORS_ALLOWED_A_BUILTIN` |
| `platform-is-below-the-business-code` | `platform/` importing `modules`, `flows`, `routes` or `integrations` |
| `shared-imports-nothing-from-src-outside-shared` | `shared/` importing anything in `src/` outside `shared/` (pure helpers) |
| `ui-is-presentation-only` | `ui/` importing `routes`, `flows`, `modules`, `integrations`, `platform` or `pwa` |
| `modules-not-up-the-stack` | A module importing `flows`, `integrations` or `routes` |
| `integrations-not-up-the-stack` | An integration importing `flows` or `routes` |
| `drizzle-orm-only-in-the-data-layer` | Any file in `src/` importing `drizzle-orm` (a type import is fine) except a module's server files, `platform/db`, the platform and integration files in `DATA_LAYER_OUTSIDE_MODULES` (the auth set-up and owner creation, the job lease, `integration_state`, the Beds24 token store) and tests. Queries live in the module that owns the table, or in `platform/db`. The files named in `SQL_IN_FLOWS_AND_SERVER` (read models that join several modules' tables, the purge, the health check) are exempt, each with a reason in the config; a new file may not join the list, and an exempt file moves its query into its module when it is next changed (decision 161) |
| `business-code-not-into-the-server-layer` | `modules`, `flows`, `integrations`, `platform` or `shared` importing `src/server/` |
| `server-layer-not-into-pages` | `src/server/` importing `routes` or `ui` |
| `flows-not-to-integrations` | A flow importing an adapter; flows get adapters as `AppServices` |
| `server-not-to-integrations` | A server function importing an adapter |
| `integrations-only-through-index` | Code outside `src/integrations/<x>/` importing anything in it but its `index.ts` |
| `integrations-not-into-other-integrations-internals` | An adapter reaching into another adapter's files |
| `no-fakes-in-app-code` | App code importing `src/integrations/fakes/` |
| `no-test-support-in-app-code` | App code importing a `*.test-support.ts` file |
| `flows-not-to-composition-root` | A flow importing `container.ts` or `container-config.ts` (the Nitro plugin is the one edge in `flows/`) |
| `composition-root-only-at-the-edges` | A value import of `container.ts` (`getServices()`) anywhere but the edges: the server function files in `src/server/` named in `SERVER_FN_FILES` (not their `*-work.ts` halves, and not any other helper), `routes/webhooks`, `routes/api`, `routes/healthz.ts` and the Nitro plugin. Type imports (`AppServices`) are fine |
| `env-only-at-the-edges` | A value import of `platform/env.ts` anywhere but `env.ts` itself, `container.ts`, `container-config.ts`, `start.ts`, `platform/db/client.ts` and `platform/auth/server.ts` |
| `croner-only-in-the-scheduler` | `croner` imported anywhere but `platform/jobs/scheduler.ts` |
| `pages-not-to-server-internals` | A page value-importing `container.ts`, `flows/`, `platform/` (except the browser half of auth), `integrations/` or any file in `src/server/` that is not one of the server function files named in `SERVER_FN_FILES` (a `*-work.ts` file or a helper, listed or new). Type imports are fine |
| `pages-not-to-flows` | A page importing a flow, even for a type: pages take view types from the server function files |
| `scanner-libraries-only-in-mrz-module` | `tesseract.js` or `mrz` imported from anywhere but `src/modules/mrz/` |
| `scanner-libraries-dynamic-import-only` | A static `import` of those two packages, even inside `src/modules/mrz/` |

Two more rules only warn: `not-to-unresolvable` (an import that does not resolve) and `no-orphans` (a source
file nothing imports; route files, tests, `start.ts`, `router.tsx`, the Nitro plugin and `.d.ts` files are left
out because the framework loads them).

Start's import protection (`importProtection` in `vite.config.ts`, behaviour `error`) backs the page rules up in the
build: a `*.server.*` file, a `*-work.*` file, `container`, `flows/`, `platform/db`, `platform/env`, `platform/auth/server`,
`platform/crypto`, `platform/jobs` and `integrations/` in the browser bundle fail the build, also when a page reaches them
through a module index, which the import rules only check one step deep. `pnpm build` is therefore part of the check.

Conventions (checked in review, not by tooling):
- Vendor code lives only in `integrations/`. Integrations import only the port types of the module
  they implement, plus `platform/http`, `platform/log`, `platform/crypto` (the Beds24 webhook compares its
  secret with `safeEqual`) and `shared`.
- Effects across modules (a cancellation revoking a code) happen in `flows/`.
- Server code never imports the scan code; the scan button loads it with `import()`.

## 7. Main flows

Scheduled jobs run in the always-on web service: croner, started by a Nitro plugin, with every cron listed in
`src/flows/scheduled/schedules.ts`. Its timers do not keep the process alive, so a container stopped by a
deploy (SIGTERM) still exits once in-flight work is done (Nitro's own task runner did not). On SIGTERM the plugin also stops
the schedules, so the dying container starts no new run; it does not release a held lease (a released lease would let
the new container start a second run beside one that is still working, and a hard kill is bounded by the lease's
expiry). What really happens on a deploy is in the next paragraph. Every run goes through `runJob`
(`src/platform/jobs/`): it takes the job's lease in `job_lease` first and is skipped while another run holds it,
also across containers (Railway runs the old and the new one side by side during a deploy). Runs log `job_done`,
`job_skipped` or `job_failed`. Each job writes `last_success` to `integration_state` when it finishes cleanly
(phase 1).

**Shutdown on a deploy.** Railway sends the old container SIGTERM when the new one is healthy. The HTTP server (srvx, inside
Nitro) then stops taking new connections and waits for the requests in flight for `SERVER_SHUTDOWN_TIMEOUT` seconds, 5
when it is unset, and then closes what is left. That variable is read by the server library, not by `src/platform/env.ts`.
The library does not exit the process: the process ends when nothing is left to do, so a job run in flight finishes
first, until Railway kills the container when `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` have passed (a hard kill, which the
lease covers). The library skips all of this when `CI` or `TEST` is set in the environment, so neither may be set on
the service. With the defaults a guest request that takes longer than 5 seconds is cut at a deploy. The owner sets
`RAILWAY_DEPLOYMENT_DRAINING_SECONDS` to 60 and `SERVER_SHUTDOWN_TIMEOUT` to 25 in Railway (settings, not code), so the
requests get 25 seconds and a job run in flight gets the rest of the 60 ([runbook](runbook.md#deploy-settings-that-live-only-in-railway)).

**Deadlines and leases.** Every run has a deadline shorter than its interval (`deadlineMs` is required): 4 minutes for the
5-minute job, 10 minutes for the pull and the daily job. A run that is not finished by then is logged `job_timed_out` and
reported failed, so the schedule in this process goes on (the scheduler skips every mark while a run is pending, and one
promise that never settles would otherwise stop it until a restart). The lease is **not** released then, because the late
run may still be working. Its length (`leaseSecondsFor`) weighs two aims: a run that was killed should block at most
the next tick and never cause a false `job_stale`, and a run still working past its deadline should not be overlapped
by the next run. Covering the next tick serves the second, but then a killed run makes the next success come three
intervals after the last one. So a job whose `job_stale` threshold (interval plus the default 20-minute grace) can wait
for that gets an interval and a half: 7.5 minutes for the 5-minute job. The others get a lease that ends a minute before
the next tick, between the deadline plus a minute and twice the deadline plus a minute: 14 minutes for the 15-minute
pull (a pull still working at the next tick is overlapped by it, which is safe: each booking is applied under its
stay lock, and the slower pull can only move the cursor back to its own start) and 21 for the daily job. It is never renewed, so a run that never settles cannot hold a job
for ever. When a late run does settle, it logs `job_late_settled` and releases its own lease (a compare on the holder),
and the next run can start. The lease holder id is also the **run id**: it is on every log line of that run (`runId`),
and the lease-taking code reads the database clock, so two containers agree.

**Pauses.** Two environment switches stop an automation on purpose, for keypad work or a guest-message problem:
`DOOR_CODES=off` (the reconciler and the daily keypad checks make no SwitchBot call) and `GUEST_MESSAGES=off` (the app holds door
codes and direct link messages in the booking chat). Only `on`/`off` are accepted, so a typo cannot pause anything. The owner's settings
`automation.door_codes_paused` and `automation.guest_messages_paused` do the same (decision 152); either one pauses
(`src/flows/scheduled/pauses.ts`). A paused step logs `step_paused` with what paused it (`by`) and reports `paused`,
which is neither a failure nor a success: it records no `last_success`, the run still counts as clean, and the paused
job is left off the stale-job watch. A pause changes no stored code, so a code on a keypad keeps working. While door
codes are paused the keypad alerts are not re-checked and their repeats are held (`holdRepeats`). `stay_unassigned`,
`times_not_set` and `window_invalid` keep repeating, and the paused reconcile step still judges them from the stays and
settings alone, with no SwitchBot call (`judgeStaysOnly`), so they resolve once the owner fixes them; the stay actions say so ("Revoke now" keeps the code working),
and "New door code" and "Retry" are refused. A booked stay checking in within 24 hours, or a code waiting to be removed,
raises one urgent `door_codes_paused` alert that repeats until acknowledged and resolves when the pause ends (decision 157). The admin header lists what is paused (`pausedSteps`, a calmer
"Paused on purpose" notice) apart from missing setup, because a pause is a choice, and each line names its switch.
`DOOR_CODES` and `GUEST_MESSAGES` are read at start, so changing one means a redeploy; the settings apply at the next
run.

| Cron (UTC) | Flows |
|---|---|
| `*/5 * * * *` | reconcile-access, send-code-messages, write-back-links, run-alert-checks, deliver-alerts (`every-5-minutes.ts`); then ping the external monitor if all succeeded. A guest action also starts the reconcile and the alert delivery at once (`run-now.ts`), under the same lease |
| `*/15 * * * *` | pull-bookings (`pull-job.ts`; **assumption** until credit costs are measured) |
| `30 1 * * *` | daily-access-checks (battery, keypad fill, cleanup of expired and orphan app codes), then purge-expired (`daily-job.ts`; 03:30–04:30 Sofia time) |

Each step runs on its own: a step that throws is logged (`job_step_failed`) and the later steps still run, but the
job then counts as failed and the monitor is not pinged. A step whose integration is not configured (no
`BEDS24_REFRESH_TOKEN`, no SwitchBot keys) is skipped with a log line (`integration_not_configured`) and does not fail
the run, except in the production environment (section 8): there a missing Beds24 or SwitchBot fails the step
(`required_integration_missing`), so the run is unclean, the monitor is not pinged, and the jobs that integration
carries stay on the stale-job watch and raise `job_stale`. The two steps that write to Beds24 (write-back-links,
send-code-messages) are skipped wherever Beds24 writes are off (`beds24_writes_off`, everywhere but production). The jobs get their
adapters from `src/container.ts`, the composition root: it reads the environment once (`container-config.ts`, pure)
and builds the real adapters, or none for an integration that is not configured. Tests build the same `AppServices`
from the fakes (`src/flows/scheduled/jobs.test-support.ts`). A job that never recorded a success is judged from the
time the process started, so a job that never runs after a deploy still raises `job_stale`.

**In production, a run is clean only with a monitor and an alert channel.** A missing monitor (HTTPS or CloudWatch) or a lack of both
Telegram and email makes the run unclean (`required_integration_missing`, logged at start and then at most once an hour), because
nobody would hear that the server stopped or that an alert had nowhere to go. Elsewhere those steps are skipped as before.

**Start-up check.** The Nitro plugin builds the services at start, which parses the environment (with every refusal rule of
`src/platform/env.ts`), the key ring and the pinned row-hash key. A bad configuration logs `config_invalid` (variable names
only, never values) and exits with code 1 before the server takes traffic, so Railway keeps the previous deployment.
`/healthz` repeats the check per request: 200 `ok`; 503 `config invalid` when the services cannot be built; 503
`database unreachable` when `select 1` fails. Neither answer carries a value, and the cause is in the log
(`healthz_config_invalid`, `healthz_database_unreachable`).

**Process failures.** `src/platform/process-crash.ts` turns an uncaught exception into one JSON line `process_crash`
(`origin: uncaughtException`) and exits with code 1, as Node does by default (Nitro's own listener would otherwise keep a
process in an unknown state running); Railway restarts it. An unhandled rejection is logged the same way and the server
keeps running.

**Locks.** A stay's check-in work, the registration plan, a problem report and the guide writes take a transaction-scoped
advisory lock by name (`lockNamedXact` and `lockNumberedXact` in `src/platform/db/lock-timeout.ts`). The wait is bounded:
the transaction gets `lock_timeout` 5 s (`LOCK_WAIT_MS`) unless it already has a shorter one, so a caller behind a stuck
holder fails with SQLSTATE 55P03 instead of waiting for ever and starving the 10-connection pool. The wait is injectable
(`lockWaitMs` in `AppServices`, passed to `withLockTimeout`), so the busy tests take 200 ms instead of 5 s. What a lock
timeout means depends on the caller: the webhook answers 500 (Beds24 retries), the owner's check-in writes, the ЕСТИ
plan and the link actions answer `busy` ("try again in a moment", `busyOnLockTimeout`, decision 148), and a guest's
problem report or check-in save fails with the generic server function error. A deadlock (SQLSTATE 40P01) is answered the
same way (`isLockTimeout` matches both): Postgres rolls the victim back with nothing written, as a lock timeout does. The
lock orders above still keep one from happening. There is no global `lock_timeout`; each flow sets its own.

**Request and run ids, `Server-Timing`.** Every request gets its own id, always generated here: it is in `requestId` on
every log line written while the request is handled and comes back in the `x-request-id` response header, so an owner
report ("it failed at 14:02, id …") finds its lines. An incoming `x-request-id` is never taken as ours, because anyone can
send one; when it is a short plain token (8–64 characters of letters, digits, `.`, `_`, `:` or `-`) it is logged beside ours
as `clientRequestId`. Every response also carries `Server-Timing: total;dur=<ms>` (the outermost middleware, total only: no
query counts or route names), so a slow guest page can be split into server and network time in the browser's network panel.
Errors log `errorName` and a short stack of file paths and function names (no message text from input).

### 7.1 Beds24 sync and link write-back

1. **Webhook.** Beds24 POSTs the V2 booking (`twoWithPersonalData`) to `/webhooks/beds24` on the
   guest host with a long random secret in a custom header (wrong secret: 401, before the body is read or copied). The
   flow (`receive-beds24-webhook`) returns a result, `unauthorized`, `invalid_body`, `accepted` or `retry_later`, and the
   route alone maps it to 401, 400, 200 or 500 (decision 142); the body read has a 10 s deadline as well as a size limit
   (`WEBHOOK_READ_TIMEOUT_MS`). **The webhook is a signal** (decision 156): Zod parses the body, allowing unknown fields
   (the schema is marked Alpha), but only the booking id is taken from it. The booking is read back with `getBooking`
   (one try, at most 5 s) and that is applied, so a body that holds the secret but not the truth changes nothing. A failed
   read (network, timeout, 5xx) answers 500 so Beds24 retries; a booking Beds24 returns that does not map answers 200 with
   nothing applied and logs `beds24_webhook_not_applied` (decision 165); without the Beds24 API nothing is applied. Each webhook costs one Beds24 read
   (credits). A body that cannot be parsed gets 400, since
   a retry cannot fix it (the pull then meets the same booking and alerts the owner). A repeat `(booking id, modifiedTime)` in
   `beds24_event` gets 200 and stops. Otherwise `apply-booking` writes the stay changes **and** the
   `beds24_event` row in one transaction, and the route answers 200. If the apply fails, nothing is
   recorded and the route answers 500, so Beds24 retries and the next pull can still apply the
   change. Beds24 and SwitchBot calls run on the next
   5-minute run (nothing waits on them in the request).
2. **Pull** (safety net): `GET /bookings` for property 369898 with `modifiedFrom` = cursor minus
   an overlap, `departureFrom` = yesterday, every status listed (confirmed, new, request,
   inquiry, cancelled) and `includeInfoItems=true`. Same `apply-booking`. The overlap is 12 hours
   (the time zone of `modifiedFrom` is unconfirmed). The cursor moves to the pull's start time only
   when every booking was applied. A booking that cannot be read does not hide the others: the readable
   ones are applied, the cursor stays where it was (so the odd booking is listed again, and the very first
   pull still imports everything readable) and the pull fails with the "Beds24 sync failing" alert; the
   `beds24_pull_failed` and `beds24_booking_invalid` log lines name the booking ids and our field names, never
   personal data. It also keeps the refresh token alive (it dies after 30 days
   unused). The access token is cached until `expiresIn`.

`apply-booking` rules (pure core, tested first):

| Case | Result |
|---|---|
| `modifiedTime` older than the highest one already seen for the booking (including from ignored events) | Stale: ignored (decision 112). An equal one is applied again, harmlessly; the same change arriving twice is stopped by the unique `beds24_event` row (decision 65) |
| Status `black` | Ignore (owner blocks, not stays) |
| `roomId` 761494 / 761495 | Apartment A10 / A11 (from the `apartment` table) |
| `roomId` 761531 (virtual Booking.com room) | Stay **unassigned**: no door code, no apartment notes, no ЕСТИ export; **urgent** owner alert at once (a booking left there does not fit one apartment for the whole stay) |
| Other room or property | Ignore and alert |
| `confirmed` or `new` | Stay confirmed; create a guest link if none is active. `new` counts as booked (**assumption**, decision 64) until P0.2 shows what it means |
| `inquiry`, `request` | Stay pending, no link. A confirmed stay that becomes pending is handled like a cancellation: link revoked unless the code is protected (phase 1.1 question 19) |
| `cancelled` | Revoke the link and codes, unless the code is protected (7.3): then both are held for the owner; ЕСТИ rows void or DEL |
| Sub-status `noShow` | ЕСТИ rows void, or DEL if exported. When Beds24 later clears the no-show, only a no-show it set itself (`no_show_by` = `beds24`) is cleared; the owner's "did not arrive" mark stays (decision 112). A stay the purge already cleared as a no-show (decision 102) and that is not cancelled is reopened when the no-show is cleared, by Beds24 or by the owner, as a reinstatement is (decision 159) |
| Dates changed | New check-in/out times; codes replaced (7.3: same PIN where possible, protected rule applies); ЕСТИ UPD if exported; link expiry moves |
| Room changed (761531 → A10/A11, A10 ↔ A11) | Codes follow the real room: old room's code revoked or held, new room's code planned; ЕСТИ: DEL for the old place and NEW for the new one if exported, otherwise void + NEW (**assumption**) |
| Cancelled → confirmed | Stay confirmed; new link. A stay whose personal data was purged takes its lead name and OTA reference back only here: any other message leaves a purged stay's lead name and OTA reference empty (the pull re-applies readable bookings while an unreadable one holds its cursor). The reinstatement also reopens the check-in, including the privacy confirmation, and takes the stay's check-in lock before the stay row, the same order as the purge |

After a webhook applies a change, the response queues link write-back and access reconciliation.
Only the booking ID is required in the authenticated signal. The API read supplies all booking data.
Successful owner actions that affect access also queue reconciliation. These steps reuse the frequent
job lease, write switches, cutover and device call budget. If the lease is busy the first attempt gets
one retry after 30 seconds. The regular job remains the fallback after a restart.

**Link write-back** (after apply, retried every 5 minutes): `writeGuestLink` adds the `GUESTLINK`
info item, or updates the existing one by id so there is never a second one. With no stored item id it
reads the booking first and updates a `GUESTLINK` item already there (an earlier create may have landed
without the app learning its id); an uncertain create is retried the same way. The returned id is
stored and the temporary encrypted URL is cleared. The stored id is cleared (set to null) when a later
Beds24 reading shows the item gone, so the next write-back creates a new one; a message that does not
carry info items leaves it as it is (decision 112). Three failures raise an alert (urgent if
arrival is within `alerts.link_failure_urgent_hours` hours, 72 by default, **assumption**). The failure
is stored as a fixed kind only (`network`, `unauthorized`, `rejected`, `rate_limited`, `unknown`), never
the vendor's text (decision 113). The app writes `GUESTLINK` only for stays arriving on or
after `links.cutover_on`. That is the shadow week: while the setting is empty no link is written for any stay (links are still made), and once it is set none is written for stays arriving
before it. Empty is a real value, not "unset": `link_missing` stays silent during it, and the admin header lists the empty date as missing setup in production once Beds24 is connected. **Assumption**, checked in P0.2 step 9: an API write that changes only info items fires no
Beds24 webhook, so there is no loop (Beds24's docs imply this but do not say it).

**Calls inside the write-back transaction.** `write-back-links` is the only flow that calls a vendor while a transaction is
open. Each link is written in its own transaction under the stay's *try*-lock (`tryLockStayLinks`: a stay that is locked is
skipped this run, never waited for), and the stay and link are read again after the lock, so a link replaced or a stay
removed meanwhile is not written. The lock has to cover the read, the Beds24 write and the stored result, or a resend and a
write-back could create two `GUESTLINK` items. The transaction holds one connection across the booking lookup and writes. Each
request uses a five-second timeout without transport retries. The database idle timeout is 60 seconds.
Other flows call the vendor outside the transaction.

**Direct booking chat.** With `GUEST_LINK_CHAT=on` in production, the existing booking follow-up and
five-minute job send the first link via `POST /bookings/messages`. They share the same lease and stay lock.
The app checks the URL against the configured origin and stored hash and skips departed guests, no-shows and
purged stays. The adapter checks the current booking before saving its first info item and again before posting.
A calendar import, conflicting link items, incomplete history, an older private link, a booking change
or disabled automation all stop the message. A matching message in the host thread counts
as delivered. With an existing item but no proof of a send, the app holds the message for owner review.
An outage between the two writes can therefore require a manual send. Acknowledgement from Beds24 does
not prove a guest received or opened the message. The owner handles direct and unknown channels manually.
For those bookings, the app writes the info item only. Pausing guest messages also holds direct link writes.

**Provider template.** Leave `GUEST_LINK_CHAT` off when using this alternative. Choose only one sender.
The owner sets up the Auto Action: Trigger Booking, Immediate, Status Confirmed and New (one Auto
Action if the status filter takes both, otherwise two), Any Booking Info Code = `GUESTLINK`, Send
Message = Booking API/Smart Email, `[BOOKINGINFOCODETEXT:GUESTLINK]` in both the Plain text and
HTML boxes. Keep network credentials and lockbox codes out of booking messages.

**Resend link** reads the current link back from the booking's `GUESTLINK` info item
(`getBooking` → `guestLinkItem.text`) and shows it with a ready English or Bulgarian message for the
owner to paste into the platform chat. The link does not change. **Replace link** rotates the token
(the old link stops working, revoke reason `rotated`, audited), updates the same info item and
shows the new link with the same ready message. Auto Actions fire once per booking, so Beds24 will
not resend by itself.

### 7.2 Check-in (with on-device document scan)

1. `openGuestLink` (`src/flows/open-guest-link.ts`) checks the token's shape, finds the link by the token's hash,
   rejects expired or revoked links with one generic answer, records the open (first and last open time, at most once a
   minute per link: a later open writes nothing, decision 145), and counts refusals per client address (decision 121). The
   home and access data load in parallel and the answer carries `Server-Timing`.
2. The form starts with the lead guest's own card. The lead guest can add the other guests, each
   saved on the server (encrypted) as soon as it is added (decision 92). A guest is `draft` while
   being entered and becomes `confirmed` when the person filling in taps "Save guest" after
   checking the fields; draft guests never completed are purged on the normal schedule. The others can also be added later through the
   link, each with their own arrival date (decision 81). Citizenship comes first and decides the
   fields. No email or phone. The page shows the privacy notice; the lead guest confirms the other
   guests were told.

| Field | Bulgarian | EU/EEA/Swiss | Other |
|---|---|---|---|
| Names | Cyrillic first, father's, last name | Latin, as printed | Latin, as printed |
| ЕГН | Required: 10 digits, checksum as a soft warning | — | — |
| Date of birth, sex (M or F) | Required | Required | Required |
| Document type, number, issuing country | Required; optional under 18 | Same | Same |
| Date of issue (decision 83) | Required; optional under 18 | Same | Required for OECD citizens (`oecd` group), optional for the rest (`other`) |

   This table lives in one file (`modules/check-in/model/required-fields.ts`), keyed by
   citizenship group, so ЕСТИ support's answer (O5) is a configuration change.

3. **Scan document** (optional per guest; a setting can switch it off). A live, guided in-page
   scanner (decision 77; its read rate is measured by `pnpm bench:mrz`). It loads the `mrz` module and self-hosted OCR
   files (about 2.8 MB gzip once, then cached), opens the camera with `getUserMedia`, and reads
   only the code lines: the back of an ID card, or the passport photo page. Nothing printed is
   read. Frames are read until every check digit is valid. Mapping: birth century (from the ЕГН
   for Bulgarians), alpha-3 → alpha-2 country (Kosovo `RKS` or `XKK` → `XK`, decision 109), P → passport, I/A/C → ID card
   (residence permits, `IR`, `AR` and `CR`, also map to ID card, with a warning for the owner to review), ЕГН only for
   nationality BGR. Bulgarians get Cyrillic names suggested from the Latin ones, with ambiguous
   letters marked, and confirm them. The guest is warned about possible name truncation and asked
   for M or F when the MRZ sex is `<`. **Date of issue:** for Bulgarian ID cards and passports held
   by Bulgarian citizens, it is worked out from the MRZ expiry date by the law's validity years for
   the holder's age, only when the check digits pass ([research](research/bg-document-validity.md)).
   One fitting date is pre-filled for the guest to confirm; when two fit (around 29 February), the
   guest picks one; otherwise (foreign documents and anything no rule fits) the guest types it. The
   guest always confirms. Video frames stay on the phone (canvases cleared, CSP `connect-src
   'self'`); image, raw MRZ and the expiry date are never stored (the date of issue is, decision
   83). **Camera blocked** (for example in an in-app browser): the guest first sees "open this
   page in your browser to scan" with a one-tap copy of the link, then the typed form (decision
   93). MRZ scanning is committed for v1 and the typed form stays as the permanent fallback
   (decision 96).
4. House rules: the rules the owner picked out, as signs, and the English and Bulgarian text from
   the `checkin.house_rules` setting (one tap away when there are signs); acceptance
   records its version and the time (decision 71), and is required to submit check-in
   (decision 89; the owner's release access stays the alternative way in). A missing "I accept" moves focus to the tick box
   and scrolls it into view.

   **The check-in step is in the address** (`?step=you|guests|rules|privacy|review`, `-check-in/check-in-steps.ts`), and each
   step is a history entry, so Back and a reload stay in check-in. The page writes the step it shows into the address in
   place of the entry, so Back never shows the same screen twice, and the page's Back button steps back through the
   history when the entry before is the step before. A move that changes only the search keeps the guest layout's shell,
   so a step costs no link check (`-guest/shell-reuse.ts`); every server call still opens the link. A step whose earlier
   steps are not done opens the first unfinished one. The language switch keeps the other search parameters. A failed
   re-read after the lead card is saved says it is saved and offers a reload; other failed re-reads show the general
   error; after a submit it reloads the page. The search schema uses `zod/mini`.
5. Submit needs a connection. Each guest is already saved encrypted on the server (decision 92);
   submit validates with the same Zod schema and, in one Postgres transaction (under a per-stay lock),
   marks the check-in complete for the lead guest and writes an audit entry. ЕСТИ rows are not written
   here: the ЕСТИ flows plan them from the confirmed guests when the owner opens the export or the
   corrections list (7.4), so a later edit or date change needs no second code path. Check-in counts as complete once the lead guest is confirmed and the house rules are
   accepted (decision 81). Until everyone booked is confirmed the stay shows "guests missing" and
   is in the 20:00 ЕСТИ reminder (7.4). Only confirmed guests count and get ЕСТИ rows. A stay takes at most
   20 guests, one of them the lead. Then it nudges the reconciler for this stay.
6. Afterwards the guest sees names and counts, never document numbers or ЕГН. Corrections go
   through the owner, who edits in the stay detail; an edit after export creates UPD rows.
7. **Release access without check-in** (Airbnb requires an alternative on request): the owner
   sets the check-in to `released` (audited) and the door code can show. The admin shows the code,
   once confirmed, with a ready English or Bulgarian chat message. The stay shows "ЕСТИ data
   missing" until the owner enters the guests in the stay detail (`entry_method` = owner), which
   completes the check-in. Only an owner completing their own lead entry on a released stay can
   skip the house rules. Every guest submission still requires the current rules. The next ЕСТИ plan
   gives the guests NEW rows. The arrival-day ЕСТИ reminder (7.4) includes the stay.

### 7.3 Door codes and the reconciler

Settings keys and defaults: [data-model.md, Settings](data-model.md#settings-and-places).

| Rule | Value |
|---|---|
| A code is wanted when | Stay confirmed, apartment assigned, not checked out, and (now ≥ check-in time − `access.lead_hours`, or check-in completed, or access released) |
| Valid window | Check-in time → check-out time (`timeLimit` code). A create or resend after the start time uses the next full minute as the start (`timing.ts`); P0.1 step 13 checks whether SwitchBot needs this |
| Guest sees the code | Check-in completed (lead guest confirmed, house rules accepted; decisions 81, 89) or released, and code confirmed. "Confirmed" means listed in the keypad's key list: necessary, not proof that the keypad accepts it. No arrival-day gate, so the phone keeps it offline |
| Directions before check-in | Access points have `show_from` = `always`, `after_check_in` or `arrival_day`. Directions and entrance instructions use `always`, so the guest sees them from the first visit (decision 97). Any code on an access point shows only after check-in |
| Access page | Network-first: online, it always fetches the current code; offline, it shows the cached one. A "your code has changed" banner shows when the code differs from the one the phone last saw. A hint suggests saving the code. The code is also sent in the platform chat through Beds24 once check-in is complete and the code is confirmed (decision 94; mechanism tested in P0.2) |
| Not confirmed in time | Urgent alert at the later of arrival − `access.alert_hours` and first create + `access.late_alert_minutes`. "Arrival" is the check-in time, and "first create" is when the current grant row was created. A replacement gets its own grace period. This is separate from the late-booking delay for link and check-in alerts (7.5) |
| Fallback | Still not confirmed: the lockbox code shows from the arrival day (Sofia time) to guests who completed check-in or were released, until check-out, plus urgent alert. A Booking.com stay still unplaced (no apartment) shows "we are confirming your apartment; the host will message you", with no code and no lockbox code (decision 82). Right after a check-in, a code still planned or being created (or no code at all yet, when the reconcile has not reached the stay) holds the lockbox back for 3 minutes (`FRESH_CHECK_IN_GRACE_MINUTES`): the run-now reconcile creates it at once and one follow-up about a minute later confirms it, while the page shows "being prepared" and re-checks every 30 seconds |
| "Code not working?" | From the arrival day, inside the code window: shows the lockbox code and instructions, urgent alert, audit entry. The screen also shows the night contact number (`contact.emergency_phone`), saved on the phone with the access page so it shows offline; revealing the lockbox code still needs a connection (decision 80). From the arrival day the access page also shows the night contact as a call link, and a line about writing to the host in the booking chat, when no door code shows yet (before check-in, or while the code is prepared); before the arrival day nothing is added. A blocked address (decision 121) gets a 429 with `Retry-After: 900` from the guest layout, a dead link a 404 |
| Protected code | Shown on the access page or sent in booking chat, and now between check-in − `access.protect_hours` and check-out. Never revoked automatically: held together with the guest link, urgent alert with a "Revoke now" button (revokes both). Only if its window overlaps another confirmed stay on that door does the alert repeat until resolved and get pinned at the top of "needs attention". A "Revoke now" the owner pressed is not planned again by the reconciler |
| Code name | `<prefix><stay short id>-<n>`. The stay short id is the Beds24 booking id written in base 36; it is worked out when needed (`stayShortId` in `src/shared/ids.ts`), never stored (decision 104). The prefix comes from `ACCESS_CODE_PREFIX` per environment (production `aptm-p-`, local `aptm-d-`). Only names with this environment's prefix are touched; the owner's manual codes and phase 0 test codes (`spike-`) never are |
| PIN | Random digits, length from settings (API allows 6–12), unique among live codes on that keypad, no trivial patterns. A grant that replaces a shown one (`replaces_grant_id`) reuses its PIN: always on the other door; on the same door only if P0.1 step 14 shows a listed PIN can be reused |
| PIN changed after it was shown | Owner alert with a ready chat message (urgent if within the protection window); the access page banner |
| New door code | "New door code" in the stay detail creates a new PIN, revokes the old one and sends the new code as in decision 94; logged (decision 98) |
| Early check-in, late check-out | On request in the chat. When the owner agrees and changes the stay's check-in or check-out time override, the code is recreated for the new window, keeping the PIN where the keypad allows (decision 100) |

Reconciler run (every 5 minutes, and right after check-in, release or a stay change):
1. Take the `access` lease; if held, stop.
2. Work out wanted codes and diff them against `access_grant` rows (both pure): plan new grants,
   cancel never-sent ones, mark unwanted ones for revoke, or hold them if protected.
3. If any grant is planned, creating, confirmed, revoking or revoke-unverified, call `listCodes()`
   once. Otherwise skip SwitchBot entirely.
4. Per grant:
   - `planned` → `createKey` → `creating`.
   - `creating` → name on the keypad (and PIN matching, when the keyList PIN decrypts) →
     `confirmed`. Not seen after 10 minutes → resend; after 5 attempts → `failed` + urgent alert
     (10 minutes and 5 attempts are **assumptions**). A refusal that says the environment is down
     (hub or keypad offline, unauthorized, rate limit, or a timeout or dropped connection) gives the
     attempt back, so a SwitchBot outage cannot fail a grant; an unknown refusal still counts.
   - `confirmed` → missing before its end → back to `creating`, logged. A keypad whose reply
     carries no `keyList` at all is unknown, not empty: it is left out of the list, no grant of it
     moves and `device_missing` is raised. A grant sent back to `creating` after it was confirmed
     keeps showing its PIN on the access page (the re-create uses the same PIN).
   - Every create or delete is refused when its code name is not this environment's (`isOwnCode`:
     it starts with `ACCESS_CODE_PREFIX`, and an empty prefix claims nothing; a restored or cloned
     database must never touch codes it does not own). Refusals are counted, logged as ONE
     `access_calls_refused_foreign_name` line per run (a count, no grant ids), and make the run
     unclean (`providerError: 'unknown'`), so the stale-job watch and the health ping react. Every
     keypad found offline in a run gets its own `device_offline` fact.
   - `revoking` → absent from the list, or past its end time (even if the list still shows it as `normal`: a time-limited code no longer opens the door) → `revoked`. Otherwise
     `deleteKey`, at most `access.delete_attempts` times with back-off (next run, then 1 h, then
     6 h; **assumption**). Still listed after that and before its end → `revoke_unverified` +
     owner alert to delete it in the SwitchBot app (urgent if its window overlaps another stay on
     that access point).
   - `revoke_unverified` → absent → `revoked`. No more API deletes.
5. Hub offline (error 171) or keypad offline (error 161) → one deduplicated urgent alert; no more
   calls for that keypad this run, the other keypads go on. Unauthorized, rate limit or network
   failure → no more calls this run. SwitchBot also answers "Unauthorized" once the daily quota is
   used up, so the call counter (step 7) tells the two apart.
6. Save changes in one Postgres transaction.
7. Count SwitchBot calls per day in `integration_state`; alert at half of the 10,000-call limit.

Daily checks (01:30 UTC, 03:30–04:30 Sofia time): expired and orphan codes with this environment's prefix get one delete
attempt each (production only), so expired codes do not fill the keypad; an alert fires when the
codes listed on a keypad pass 80% of its limit (limit from P0.1 step 16). Lock and keypad battery
is read for doors with an arrival in the next 3 days; low battery raises a normal alert
(threshold `access.battery_low_percent`, 20% by default, an **assumption**).

With deletes capped, a run costs one list call plus a few creates, far below SwitchBot's 10,000
calls a day. SwitchBot cannot edit a code, so a room move or date change revokes (or holds) the old
grant and plans a new one with a new name, reusing the PIN where possible.

### 7.4 ЕСТИ export

1. The ЕСТИ page lists pending rows per apartment and each guest’s registration state and masked name.
   The page explains blockers such as a missing place ID, night price, times or guest details. An unreadable
   ID blocks only that guest. Other confirmed guests can still be exported. The stay page checks the same
   rules without writing registration rows.
2. Export one apartment at a time (one file per place, **assumption**). The flow decrypts the
   identities; the `esti-csv` channel writes semicolon-delimited UTF-8 with a header row,
   date-time columns as `DD.MM.YYYY HH:MI`, `BirthDate` as `DD.MM.YYYY`, and
   `RegistrationTypeCode` NEW, UPD or DEL. Lengths are checked (names 150, document number 20,
   ЕГН 10; limits in `src/shared/esti-limits.ts`). A cell that starts like a spreadsheet formula (`=`, `+`, `-`, `@`, tab or carriage return) is refused:
   the export names the row and column and stops, and never changes the value (decision 108). Check-in also accepts
   document numbers of letters and digits only (up to 20).
3. One transaction: batch row, rows marked exported, audit entry with counts only. Each row keeps a
   frozen copy of what was exported (arrival and departure day, check-in and check-out time, room, average
   night price). A later change is compared with that copy, so a change of a default in settings (price or times)
   makes no UPD for a stay already exported; only a change to the stay's own values does (decision 107). The
   `row_hash` is an HMAC with a key derived from `DATA_KEY_V1` by HKDF (`registration.row_hash`; decision 103). The file goes
   to the browser and is never stored.
4. After the portal accepts the upload, the owner confirms **Mark submitted**. **Undo submission** restores
   the same batch to exported and leaves the portal untouched. **Discard batch** returns its rows to pending.
   For an entry already made by hand, the owner can confirm **Registered by hand** on a pending NEW row
   from the guest’s arrival day. The row becomes `done_in_portal` without a batch and retains its snapshot
   for future corrections. Each action and its audit row share a transaction.
   The page also lists stays with missing guest details in the reminder window, even with no CSV rows.
   Once the stay has ended, an owner who entered everyone directly in the portal can confirm the whole
   stay if it has no local guests or registration history. Under the registration and check-in locks the
   app checks the stay revision, records `stay.esti_portal_confirmed_at`, resolves its ЕСТИ reminder
   and audits the action in one transaction. This creates no guest, row or batch. The owner can undo it
   before entering guests locally. Changes to the booked dates, apartment, guest mix, booking status,
   no-show or early departure invalidate the confirmation.
5. Values from the stay: floor 3, room A10 or A11. Each row uses the guest's own arrival and
   departure dates (decision 81), which default to the stay's check-in and check-out times. **Assumptions:**
   registration date = check-in time; tourist package = no; average night price = the stay's
   override, else the apartment's default from settings (owner decision pending, product spec
   question 8).
6. Corrections: an edit after export adds UPD; a cancellation or no-show adds DEL; a room move adds
   DEL for the old place and NEW for the new one (**assumption**, decision 73). While
   `esti.corrections_in_csv` is off (until O5 or P0.5 confirms how ЕСТИ matches UPD and DEL rows),
   these rows stay out of the CSV and are listed as **corrections due**; the owner makes them in
   the portal and marks them done. If ЕСТИ matches by an id it assigns, the owner can paste that id
   on the registration (`esti_registration_id`).
7. At `esti.reminder_time` (20:00 Sofia) on the arrival day, or at the stay's check-in time when that is earlier, any stay whose guests are not in a
   submitted batch raises an alert: pending or exported rows, a stay that shows "guests missing"
   (decision 81), or a released stay with no guests entered. The law says "immediately".
8. Later, a RegiX channel implements the same interface in an `automatic` mode.

### 7.5 Problem reports and alerts

- Guests can report from the arrival day (Sofia) until the link expires (before that, the platform chat):
  category and text (1–2000 characters). **Built without photos**; the photo (uploaded through the app to a
  private key in the Railway bucket, thumbnail by `sharp`, decision 78) comes with media. Only a booked stay
  that is not a no-show and whose link is not held can report; the home and access pages link to
  `/s/$token/report` while that holds.
- **Sending** (`server/guest/problems.ts` → `flows/report-problem.ts`): the link is opened first
  (`openLinkForRequest`); a POST with a zod validator. One transaction takes a per-stay advisory lock, replays a
  known `client_id` as "already sent" (no second row, no second alert), counts the stay's reports since Sofia
  midnight (at most 10 a day, counted in the database), creates the report and raises the urgent `problem_report`
  alert (category, stay short id, apartment, dates and the `/admin/problems` link; never the text). After the
  response, `deliverAlertsNow` sends it at once under the 5-minute job's lease. The guest sees "The host has been
  told" with the category and time, and their own stay's reports (category, time, open or resolved) only.
- **Offline outbox** (`src/pwa/problem-outbox.ts`, IndexedDB `guest-outbox` / `problem-reports`; no Background
  Sync): each report gets `client_id = crypto.randomUUID()`, is stored, then sent, and is cleared once the server
  answers. An entry holds only the category, text, client id and a SHA-256 hash of the link token (never the
  token). Without a connection the page says "Saved on your phone; it will be sent when you are online". The
  outbox is sent again on the `online` event and on every guest page load for that stay (`OutboxSync` in
  `s.$token/route.tsx`), one flush at a time per store, stopping at the first network failure. A refusal (daily
  cap, reporting closed, dead link, invalid) drops the entry and tells the guest to use the booking chat.
- **Owner** (`/admin/problems`, adminAuth, zod, POST for writes): open reports first, then resolved, with
  apartment, stay short id and dates, category and time. The text is not in the list; "Read the message" fetches
  it and is audited as `problem_report_viewed` every time. "Resolve" (optional owner note, 1000 characters) closes
  the report and its alert, audited as `problem_resolved` (category and whether a note was written, never the
  note). The alert can still be resolved on its own from the alerts page. "Problems" in the admin nav shows the
  open count; the stay page lists the stay's reports; an open report counts as "needs attention", also after
  departure.
- One open alert per dedupe key. Urgent kinds (decision 70): code unconfirmed or failed, "code not
  working?", revoke unverified overlapping another stay, hub or keypad offline, problem reports,
  held protected code, unassigned stay, check-in missing on the arrival day, no code can be made
  (`times_not_set`, `window_invalid`, `pin_unavailable`), keypad missing from the device list
  (`device_missing`), link write-back failing within `alerts.link_failure_urgent_hours` (72) of arrival, a Beds24 sync that
  keeps failing (`sync_failing`, once: only when no pull has succeeded for 30 minutes, two missed 15-minute pulls, or, with no success on record, when the first failure is 30 minutes old; it names the cause, see below), a stay arriving within that time with no written guest link (`link_missing`),
  an apartment with no active access point for such a stay (`no_access_point`) and door codes paused while a guest
  arrives (`door_codes_paused`) → Telegram and email. Normal → email. An urgent alert goes
  to both channels at once; each channel is retried on its own, so a Telegram failure does not hold back the
  email. If both fail, admin shows a banner. The alerts module alone decides severity from the facts other
  modules report (decision 105); `access` and `guest-links` carry no urgency of their own. **Repeats**, both every
  `alerts.repeat_minutes` (10–15) on Telegram, or by email when Telegram is not configured, then at most every 30 minutes
  (never on both, so a working Telegram is not joined by an email every few minutes; and a mail plan has a daily quota).
  (a) the "way in" kinds (code unconfirmed or
  failed, "Code not working?", check-in missing on the arrival day; decision 84; plus the three
  "no code can be made" kinds, decision 105; plus `link_missing`, `no_access_point` and `door_codes_paused`) repeat until the
  owner taps "acknowledge" in admin or the cause is resolved; the open alert stores
  `acknowledged_at`; (b) a held code, or a revoke-unverified code, whose window overlaps another
  stay repeats until resolved; acknowledging does not stop it. A held code that overlaps nothing is
  urgent but does not repeat; a revoke-unverified code that overlaps nothing is a normal alert.
  The settings accept `alerts.repeat_minutes` only from 10 to 15 (decision 84). A channel that fails with `network`,
  `unauthorized` or `rate_limited` (a spent mail quota) is not tried again in the same run.
- **`sync_failing` causes and refused tokens** (decision 146). One alert kind covers every source that keeps failing, so
  a new cause needs no migration. The source is `webhook`, `pull`, `token`, `switchbot` or `data_key`; the reason is
  the vendor's error kind or why the pull could not finish, from a closed list (`unauthorized`, `rate_limited`, `network`,
  `invalid_response`, `rejected`, `unknown`, `apply_conflict`, `unreadable_booking`), never the vendor's text. A refused
  credential is its own alert with its own dedupe key, because an alert already open for another cause keeps its text:
  "Beds24 token refused" (`beds24:<source>:unauthorized`) and "SwitchBot token refused" (`switchbot:credentials`) tell the
  owner to renew the token, and the SwitchBot one clears only when SwitchBot actually answered in the run (a run that made
  no call proves nothing). SwitchBot also answers "unauthorized" once the day's calls are used up; the text says so.
  "Guest names cannot be read" (`data_key:lead_names`, decision 147) is raised while a recent or upcoming stay (the alert-check window) holds a lead name that cannot
  be decrypted, which usually means `DATA_KEY_V1` is wrong or a restored database came with a different key.
- Time-based kinds (run-alert-checks): link not opened at arrival − `alerts.link_unopened_hours`;
  check-in not complete at arrival − `alerts.checkin_missing_hours` (email) and
  `alerts.checkin_missing_urgent_hours` before check-in time on the arrival day (urgent). For a stay whose link is written after the normal alert point has passed, the "link
  not opened" and "check-in not complete" alerts fire `alerts.late_booking_delay_minutes` (60,
  **assumption**) after the link is written, instead of at once. Both wait for the link to be written: during
  the shadow week, before the cut-over or while write-back fails, only the urgent arrival-day check-in alert,
  the link write-back alert and (outside the shadow week) `link_missing` can fire. Each links to an admin page with a ready
  English and Bulgarian chat message and "release access".
- **Arrival readiness** (urgent, "way in" repeat; run-alert-checks, stays whose check-in is not done and that have not
  departed, from `alerts.link_failure_urgent_hours` (72) before check-in, or from arrival-day midnight Sofia when no
  check-in time is set): `link_missing` when the stay has no written guest link. It does not wait for a written link
  and does not count failed writes (that is `link_not_written`), so it also covers a link that was never made
  and a `links.cutover_on` that is not a date (the settings refuse one, so that does not happen in practice). It is not judged at all (and an open one resolves) during the shadow week: while `links.cutover_on` is empty,
  and for a stay arriving before the cut-over day; where Beds24 writes are not possible (staging and local: writes off,
  or no Beds24 token); and while a `link_not_written` alert is open for the stay, which already says the write is
  failing. A booking that changed less than `alerts.late_booking_delay_minutes` ago is given that time first. `no_access_point` when the stay's apartment has no
  active access point at all (its own or a shared one: keypad, lockbox, instructions), so the guest would see no way in;
  it links to Settings. Both are keyed per stay (`<kind>:<stay id>`), owned by the `time_checks` source, and clear when
  the cause is fixed or the stay is cancelled, checked in or departed.
- **ЕСТИ reminder** (normal): from `esti.reminder_time` (20:00 Sofia) on the arrival day, or from the stay's check-in
  time when that is earlier. The seven-day window follows each guest’s own arrival or later entry and starts again
  for a new correction. Guests registered by hand count as submitted. For missing details the seven-day
  window follows the booked arrival. A whole-stay confirmation covers this gap only while there are no
  guest or registration records. Undo makes a due reminder eligible again on the next check. The month
  lock (data for a month locks 7 days after its end, research/esti-2026-update.md) has no alert of its own yet.
- **No personal data in alerts:** the stay's short id, apartment, dates, category and an admin
  link only. A unit test checks every alert kind. Alert subjects and audit details accept only
  fixed shapes: row ids must look like UUIDs, a short id like a base-36 number, a job name must be a
  known job, and an admin link must start with the admin origin plus `/admin` and never contain `/s/`;
  free text is refused (decision 111).
- **Near stay changed** (urgent, decision 70): raised inside the transaction that applies a Beds24 change (webhook and
  pull, `apply-booking`), so a failed raise rolls the change back and the next delivery raises it again. It fires when
  the stay is cancelled, moved to another room or has its dates changed, and the guest has seen the way in: a door
  code shown and inside its protection window (`access.protect_hours`, on the code's own window; "shown" counts any of
  the stay's grants for that door, revoked and replaced ones included, `isStayCodeProtected`), or the lockbox fallback
  shown and the departure day not yet past. One open alert per stay and type of change (decision 105). An event: the owner resolves it, or the departure
  clean-up does.
- **Chat send failed and booking ignored** (normal, no repeat; decision 120): `code_chat_failed` when the door code could
  not be sent in the booking chat after the allowed tries (the owner sends it by hand); `booking_ignored` for a Beds24
  booking recorded as ignored (unknown room, another property, or a stay turned into an owner block), derived each run from
  the recorded events (`ignored-booking-alerts.ts`), so it resolves when the booking is applied.
- **Door codes paused** (urgent, "way in" repeat; run-alert-checks, decision 157): while door codes are paused (the switch or the
  setting, "Pauses" above), a booked stay whose check-in is within 24 hours, or a code that should be removed (a revoke not
  done yet, or a sent code of a stay that is no longer booked), raises one `door_codes_paused` alert. It is not a keypad
  alert, so the pause does not hold its repeats. It stays open for as long as the pause lasts, even once its reason has
  passed, and resolves when the pause is lifted. Its text names a count of stays and codes and the first arrival date, never a stay.
- **Resolving by hand** (`resolve-alert.ts`, audited as `alert_resolved`): the owner can resolve only event alerts that no
  check owns; the others clear by themselves when the cause is fixed. The departure clean-up resolves a stay's event alerts
  once the departure day is past and the alert has been delivered (Telegram or email), except the lockbox one.
- **Change the lockbox code** (normal, email; phase 1.1 question 11, provisional): the 5-minute alert checks raise
  `lockbox_code_change` once per stay that saw the lockbox fallback (`stay.fallback_shown_at`), after its departure day
  (Sofia), for stays that left in the last 14 days. "Once" counts resolved alerts too. The departure clean-up leaves
  it open; the owner resolves it after changing the code.
- **Test alert** (go-live gate 6): "Send a test alert" on the settings page sends one fixed message, with no guest
  data and no link, through each configured channel and shows sent, failed (the error kind in plain words) or not set
  up per channel. Audited as `test_alert_sent` (outcomes only); at most one test per 30 s, kept in memory.
- **Undeliverable alerts** (decision 158): when sends were tried in a run and none got through, whatever the error (a revoked
  token, a spent mail quota, a wrong chat id, a vendor outage), the delivery step fails (`alerts_undeliverable` in the log),
  so the run is not clean and the external monitor is not pinged. One failed run is enough: the monitor's 20-minute grace
  absorbs a single transient failure. One channel failing while the other delivers is a log line only.
- **Email delivery.** Choose one provider. Resend supports its idempotency header. SES v2 sends a UTF-8 plain-text
  message to one configured owner inbox. SES has no request idempotency key and the adapter makes a single attempt.
  An ambiguous timeout can still lead to a duplicate if a future delivery cycle retries the alert. Provider error bodies,
  addresses and credentials never enter the delivery log.
- **Job health.** Each successful five-minute run calls the HTTPS monitor or publishes one CloudWatch count.
  The latter uses `FiveMinuteJobSuccess` in `CheckInFYI/Production`, without dimensions or guest information.
  Only Railway production may publish this metric. Configure the external alarm separately for the 20-minute grace
  (`jobs.monitor_grace_minutes`). The admin header shows the last reconciliation and booking pull.
- **AWS integration.** The server uses the MIT-licensed `aws4fetch` dependency only for Signature Version 4.
  The app retains its existing HTTP timeouts, redacted logs and explicit retry policy. Requests use fixed AWS hosts
  in the configured region and reject redirects. Credentials come from the alert settings alone.

#### Owner installation and Web Push

The admin and sign-in pages use `/owner.webmanifest`, with `/admin` as the app identity, scope and start page.
The separate `/owner-sw.js` registration handles visible notifications and network-only navigation under that
scope. A failed navigation shows a static, script-free retry page. No guest token, booking, owner response or
edit goes into an offline cache. The existing guest installation and offline outbox are independent.

The authenticated Notifications page registers a device only after a gesture and browser permission.
The admin URL supplies the VAPID contact. Phone delivery requires a hosted HTTPS origin and two-step sign-in.
Local development can use the admin without creating phone subscriptions.
An exclusive Web Lock serializes enrollment in tabs sharing a browser profile. A status read takes a shared
lock to wait for a pending enrollment before checking the local subscription. With the exclusive lock held,
enrollment checks the local endpoint against the server before replacing a stranded subscription. The client
limits local subscription changes to six seconds each. A late reply cannot continue a timed-out enrollment.
A newly issued unsupported endpoint is disconnected locally without sending it to the app server.
A browser that already has an unsupported subscription can still manage its other devices.
The server stores the VAPID pair, origin and up to eight subscriptions in `owner_push.registry`, using the
same field encryption and rotation as other encrypted state. Only the public key and safe device summaries
leave the server. Server-only `web-push` (MPL-2.0) implements standard payload encryption and VAPID signing.
The adapter supplies a bounded HTTPS transport to approved push services without redirects. Neither endpoint
nor provider response body is logged.

A restored backup may predate a device removal. Clear the restored phone registry before connecting
web instances. A combined database and decryption key exposure also requires device-side subscription
deactivation and fresh signing keys. See [Reset phone delivery](runbook.md#reset-phone-delivery).

Scheduled and immediate phone alerts share an `owner-alert-push` lease. Scheduled push starts after the primary
job returns, outside both the scheduler guard and the job lease for primary channels and door codes.
For a guest report, phone push starts alongside primary delivery. Slow email or Telegram delivery cannot
hold up the first phone attempt. If an immediate alert or activity attempt finds another push in
progress, it schedules one follow-up seven seconds later. Each stream has its own lease. A scheduled
tick also checks both phone streams when the main job skips because another instance holds its lease.
Both push streams select the current owner and active devices after reading the events, so a phone removed
before a new event cannot receive it. A message already handed to a provider may still arrive. Pairing
snapshots current open alert IDs and severity so old alerts stay quiet. A new open ID or a promotion
to urgent can notify each opted-in device once
per delivery group. Ordinary repeats are ignored. Only the active owner's devices on the current origin qualify.
Successful sends update the snapshot under a row lock after the network request. An immutable pairing ID protects
against late replies after removal. Preference changes require the matching ID and current version. They preserve
pending retries in categories that still apply and skip newly included backlog. A pairing or edit during the
alert query waits for the next sweep so an outdated snapshot cannot replay a resolved alert. Expired endpoints are dropped.
An in-progress settings change stays pending across admin navigation. Other open tabs receive a refresh
signal by BroadcastChannel or a temporary storage event without any subscription data, then fetch the current
state from the server. Returning to the page also rechecks
permission and pairing. Setup reads take the registry lock and wait behind pending writes, even when
the browser stopped waiting for a write. The next explicit enrollment renews any stranded local subscription.
Opening Notifications under a replacement account retires the previous owner's devices under a registry lock.
Push is independent of primary-channel delivery flags, acknowledgements and job health.
Only category, urgency and counts go into the encrypted payload. Notification taps use fixed local destinations,
with normal owner authentication. A matching open page must confirm a current two-step owner session
with the server before the worker focuses it. If that check fails, times out or the offline page is still
open, the worker opens the destination through normal authentication. The Alerts page orders
urgent items first across pages of 200. Its count and open list share a read-only database snapshot.
Badge counts refresh on delivery and while using the app. In the foreground, a fresh server check verifies
the pairing and reads the open count. A removed pairing clears the badge on refresh.

The default phone preference also includes the first valid open of a guest link and a guest-submitted check-in.
These events come from stored first-open and completion timestamps. Both the activity page and push require
a matching `check_in_completed` audit with the guest actor and current check-in ID. Earlier releases inferred
the actor from the lead and lacked this reference, so older completions remain in the stay history only.
The activity page shows the last seven days in Sofia time. No additional event log is kept.
A separate `owner-guest-activity` lease covers sends after
the guest response and the five-minute retry. It never takes the door-code lease. Only activity after opting in
and within the last 24 hours qualifies for delivery. Repeated page visits, owner submissions, cancellations,
no-shows and revoked links do not create new activity notifications. Successful batches merge the delivery keys
still inside that window, so undoing a no-show cannot replay an earlier opening.

### 7.6 Purge (daily) and erasure

Clears guest identities (including the date of issue), lead names, PINs, `registration.row_hash` and
`registration.esti_registration_id`, old links, problem-report texts and owner notes (`purged_at` set; the row stays) after check-out +
`retention.problem_days`, problem photos (later) and old events by [data-model.md, Retention](data-model.md#retention).
ID data is kept 2 years from check-out (`retention.id_days` = 732, so two calendar years hold across a 29 February; provisional, decision 88). Until
the owner confirms it, admin shows the setting as provisional; the accountant (O7) or ЕСТИ's answer
(O5) can still change it.

- **Cancelled and no-show stays** (decision 102): if nothing was submitted to ЕСТИ (no registration row with status `exported`, `submitted` or
  `done_in_portal`), their ID data
  is deleted after `retention.cancelled_grace_days` (*proposal:* 7); otherwise it is kept 2 years
  from the booked check-out date.
- **Guests entered but never completed** (decision 92) are purged on the normal schedule.
- **Judged again under the lock** (decision 159): the listing only picks candidates. Each stay is purged in its own transaction,
  under its check-in lock (the one a reinstatement and a no-show clear take), and is read again there with its row locked
  (`FOR NO KEY UPDATE`, after the check-in lock) and judged again. A stay reinstated or with its no-show cleared since the listing
  keeps its data, also when that write is still in flight: the purge waits for it and reads the result. One reinstated or
  with its no-show cleared after the purge reopens: `purged_at` cleared, purged guests removed, check-in started over.
  After the last stay, one sweep clears `row_hash` and `esti_registration_id` on any row of a purged stay that still
  holds one (a row the ЕСТИ plan inserted while its stay was being purged).
- **Erase guest data now** (decision 101): an action in the stay detail (`erase-guest-data` flow,
  logged in the audit log). During retention it keeps only the fields the ЕСТИ register duty
  requires and erases the rest (problem-report texts and owner notes, photos later, house-rules records). The stay page
  carries the procedure for an erasure request (`EraseSection`), and the [runbook](runbook.md#a-guests-erasure-or-access-request)
  says what the owner can and cannot do.
- The controller is „Ел енд Ди“ ООД, which holds the Railway, Beds24, Resend and Telegram
  accounts (decision 90). Data sits in Railway's EU region (Postgres, bucket); whether database
  backups stay in the EU is an open question for Railway support.

### 7.7 Guidebook and Wi-Fi

**Getting here** uses the first published, readable directions block in guide order for the building
and for the assigned apartment. An `arrival` block belongs to a shared entrance guide visible before
check-in. A `door` block belongs to an apartment entrance guide and follows its visibility setting.
The editor creates the latter with after-check-in visibility. Writes lock the guide, check scope
and reject duplicate directions blocks. A change of category or apartment cannot silently move
saved directions to a different audience. Existing entrance guides require no conversion.

Home, Access and the guide use the normal guide visibility rules. The stay query rechecks the
assignment before returning the apartment name and floor. Only the first photo id travels with a
summary. The guest photo route still checks membership in the visible guide. Map links send decimal
coordinates only, with no referrer. Home sets `x-arrival-until` when it includes directions. Saved
pages and the open card expire at the earlier of link expiry and check-out. A per-stay hash in
`x-arrival-assignment` lets the worker reject an old route, its images and Access after a refreshed
Home shows a different apartment, even within the usual cache refresh interval. After check-in the
offline list prioritises these guides ahead of other guides within the existing page limit.

**Guest Wi-Fi** has dedicated apartment settings. The owner saves the exact network name and password
together. The settings read returns the network name and setup state. The audit trail records the
apartment id and field name only. Home reads the current assignment for a confirmed, checked-in or
owner-released stay with a valid link. A held link, a no-show, early departure, purge or check-out
hides the card. A decryption failure leaves the page usable and flags that apartment in Settings.
The guest card and an owner's unsaved draft render a personal Wi-Fi QR code on the device with
`qrcode.react`. To preview a saved network, a separate owner-authenticated POST reads one apartment
and renders the same QR on the server. Its `no-store` response contains the name and an SVG image.
The image encodes the password and is discarded when the dialog closes. The owner form stays blank
for the saved password.
Home responses containing the pair carry `x-wifi-until`. The service worker rejects the entire saved
response at that deadline. An open page checks the same deadline on a timer and on resume.
The optional `#wifi` fragment selects a category on the existing offline report page.


- **Editing** (owner only, `/admin/guides`): a guide has an English title (required; its address, the slug, is made
  from it and changes with it), an optional Bulgarian title, a category, an apartment or "shared", when guests see it
  (`before_check_in` or `after_check_in`) and an order. Blocks include text, photos, steps, checklists,
  info cards, link buttons, arrival details and door directions. Each guide holds up to 50 bilingual blocks. Every block is checked against its
  Zod schema in `modules/guides/model/blocks.ts` on the server; a stored block that no longer passes (or a video) is
  left out of the guest page and the preview. A link may only be `https:`, `tel:` or `geo:`; anything else
  (`javascript:`, `data:`, `http:`) is refused. A step may have one photo. Moving a step carries both languages and the photo. Publishing needs at
  least one readable block. Writes are audited (`guide_created`, `guide_changed` with field names only,
  `guide_published`, `guide_unpublished`, `guide_deleted`). Deleting a guide clears any access point's link to it.
- **Guide photos** can be standalone with optional bilingual captions or attached to individual steps.
  The editor accepts up to 24 MiB per local file. It checks the raster signature, decodes the photo
  on the device, resamples to at most 2048 pixels per edge and removes application metadata.
  The original photo and filename stay local. Owner POST `/api/guide-photos/<guideId>` accepts at
  most 4 MiB of JPEG. The server independently checks the session and second factor, limits decoded
  pixels, corrects orientation and creates a metadata-free WebP up to 1600 pixels per edge and 1 MiB.
  The owner library uses a 192-pixel thumbnail generated on demand. Owner responses are `no-store`.
- **Lifetime.** A new media row records the random object key before upload. Attaching the photo
  requires a matching live row for the guide under lock. A guide may use up to 24 distinct photos.
  The preview renders valid unsaved changes for the owner. Guests see a photo only once attached
  to a saved block on a visible guide. Each daily sweep considers unreferenced uploads at least
  24 hours old, checks even draft and unreadable blocks, marks removals under lock, then deletes
  objects outside the transaction. It retries interrupted deletions on the next run.
- **Who sees what** (`flows/guest-guides.ts`, `modules/guides/model/visibility.ts`): published guides only; a shared
  guide for every stay and an apartment's guide for its stays; `before_check_in` from the first visit,
  `after_check_in` once check-in is completed or access released. A held, cancelled or no-show stay sees none. A
  guide not open yet answers 404 with a plain "not available" page.
- **Guest pages:** the home page lists the open guides by category in the guest's language (English when the
  Bulgarian text is empty, marked `lang="en"`), check-out guides last; on the departure day its check-out card links
  them too (`flows/load-guest-home.ts` `isDepartureDay`, decision 167); the access page links the guide an access
  point names. A guide page
  saves itself for offline like home and access (`sw.js` already keeps every `/s/` page network-first); after check-in
  the home page has every open guide saved already, and drops a saved guide that is no longer open (decision 169). A link
  button opens in a new tab with `rel="noopener noreferrer"`; the copy button uses the clipboard API and says
  "Copied".
- **Guest images** at `/s/<token>/photos/<slug>/<id>` require a valid guest link, an open guide
  and membership of the photo in that guide. Asset requests do not record a link opening.
  `x-guide-photos` lists only media ids. The worker constructs paths for that stay and guide
  and checks that every image is present before claiming offline success. A photo also requires
  a valid saved parent page. The earlier of link expiry and check-out is the deadline in
  `x-guide-until` on both responses. Revocation can only be learned when back online.

## 8. Environments, secrets, CI

| Environment | App | Database and files | Integrations |
|---|---|---|---|
| Local | `pnpm dev` (Vite dev server, port 3000) | A local Postgres (`DATABASE_URL` in `.env.local`, see `.env.example`) with photos optional. `pnpm seed:dev` makes a stay with a working guest link (it refuses a database that is not on this machine) | An integration without its variables is left out (null) and its step is skipped and logged; only tests use fakes. A real SwitchBot only when its token and secret are set, with prefix `aptm-d-`; no orphan cleanup |
| Production | Railway project `apt-manager`, environment `production`, service `web` | Railway Postgres 18 in `europe-west4`; private guide photo bucket in Amsterdam | Real |

There is a Railway environment `staging` as well, for rehearsals and for recording vendor replies (below): door-code prefix
`aptm-s-` and no Beds24 token. Its owner login may be password-only (`OWNER_SECOND_FACTOR=off`) only while it has no
SwitchBot or Beds24 keys; with its own SwitchBot keys (the keypad test) it asks for the authenticator app, as production
does. Staging follows `release/guest-v1`. Production follows `master`. Each has its own CI gate.

**Environment safety.** Railway injects `RAILWAY_ENVIRONMENT_NAME` (`production` or `staging`) into every running
service; nobody sets it, and a copied or reset variable block cannot drop it. It is absent locally, in CI and in the
e2e build (which runs with `NODE_ENV=production`, so `NODE_ENV` is never used for these rules). `src/platform/env.ts`
refuses to start when:

- `OWNER_SECOND_FACTOR=off` is set in the `production` environment, anywhere with the production prefix `aptm-p-`, or in any
  environment while `SWITCHBOT_TOKEN` or `BEDS24_REFRESH_TOKEN` is set (they reach real door codes and real bookings);
- `ACCESS_CODE_PREFIX` is set on Railway and is `aptm-p-` in any environment but `production`, or is not `aptm-p-`
  in `production` (a staging service with the production prefix would delete production's door codes as orphans; a
  production one without it never cleans up);
- `BEDS24_REFRESH_TOKEN` is set without `GUEST_ORIGIN` (bookings imported meanwhile would never get a link).

Where `OWNER_SECOND_FACTOR=off` is allowed it starts the app with a `warn` log line, `owner_second_factor_off`, at every start.

A refused start keeps the previous deployment on Railway (`/healthz` reads the environment). Rules that also depend on
`RAILWAY_ENVIRONMENT_NAME === 'production'` (`container-config.ts`, `isProduction`):

- **Beds24 writes** (the guest-link write-back and the door-code messages) happen in production only. Elsewhere the
  adapters make no HTTP call (`writesEnabled` and `AppServices.beds24WritesEnabled` are required, with no default; the answer is `rejected` with a fixed "writes are off" detail), the two
  steps are skipped with `beds24_writes_off`, and Resend or Replace after the cut-over are refused in plain words.
  Reads (the pull, the webhook) are not affected, so a staging server with the token imports bookings but cannot
  reach a guest.
- **Required integrations:** a missing Beds24 or SwitchBot fails its steps (section 7), is logged as
  `required_integration_missing` at start-up and then at most once an hour per integration, and the admin header
  lists what is missing (Beds24, the empty guest-link cut-over date once Beds24 is connected, SwitchBot, an alert
  channel, job monitor) in one danger notice.
- **Orphan-code cleanup** (the daily delete of expired and orphan codes) runs only when `isProduction` and the prefix
  is `aptm-p-`. The start-up line `integrations_configured` names the environment (`local` when Railway sets none)
  and whether Beds24 writes are on.

**Deploy.** Railway deploys `master` from GitHub, with "Wait for CI" on (below), and builds it with Railpack (Node 24 from
`.node-version`, pnpm from `packageManager`; confirm the Node version in the first build log after the move to 24). The
pre-deploy command `pnpm db:migrate` applies new migrations first; if it fails, the deploy stops. Then `pnpm start` runs
`.output/server/index.mjs`, and Railway waits for `/healthz` (60 s timeout) before it switches over. During a
deploy the old and the new container run side by side for a short time; the job leases (section 7) cover that.
Service settings are set in Railway, because `railway.json` is no longer read; moving them into Railway's code
config is left for later, so the runbook keeps a checklist of what they must be
([runbook](runbook.md#deploy-settings-that-live-only-in-railway)). `/healthz` checks the configuration and the database, not
the migration version; a failed pre-deploy migration stops the deploy before any container is replaced. `.railwayignore` keeps `spikes/`, `docs/` and `.secrets/` out of an upload by `railway up`.

**Secrets and variables.** Railway variables in production; `.env.local` (gitignored) locally; originals of
secrets in the gitignored `.secrets/`. Never in the repository or the docs. `src/platform/env.ts` checks the
required ones the first time they are read (not at build time) and names the missing ones without printing values.

| Variable | Purpose | Status |
|---|---|---|
| `DATABASE_URL` | Postgres; a reference to the Railway Postgres service in production. Must be local, Railway-private (`.railway.internal`) or carry an encrypting `sslmode`, and carry no query parameter but one `sslmode` (node-postgres reads `host` and a repeated `sslmode` its own way); the app does not start otherwise. Railway's reference has none | Set |
| `BEDS24_WEBHOOK_SECRET` | Secret header on `/webhooks/beds24` (at least 32 characters) | Set |
| `BETTER_AUTH_SECRET` | Signs session cookies, encrypts TOTP secrets and recovery codes (at least 32 characters). Changing it signs the owner out and makes the authenticator set-up unreadable | Set |
| `BETTER_AUTH_SECRETS` | **Refused at start** (plural): Better Auth would use it instead of `BETTER_AUTH_SECRET` and ignore the app's secret | Never set |
| `BETTER_AUTH_URL` | The public origin for owner sign-in and notification links, without a path. Use HTTPS outside local development | Required |
| `PREVIOUS_ADMIN_ORIGIN` | The previous owner origin during a move. Recognises old bookmarks and saved alert links. Grants no sign-in or CSRF trust | Optional |
| `GUEST_ORIGIN` | The guest link host (decision 79), a bare origin; also trusted by the CSRF check. Guest links cannot be issued without it | **Required** when `BEDS24_REFRESH_TOKEN` is set; set in production |
| `RAILWAY_ENVIRONMENT_NAME` | `production` or `staging`, set by Railway itself, never by hand. Keys the environment-safety rules above; unset locally, in CI and in the e2e build | System-set |
| `DATA_KEY_V1` | The first data key: field encryption of ID data and door codes, 64 hex characters (`openssl rand -hex 32`). The ЕСТИ row-hash key is derived from it | **Required**: the app does not start without it |
| `DATA_KEY_V2` … `DATA_KEY_V9` | More data keys for a rotation, 64 hex characters each. Every key that still has stored values must stay set | Unset until a rotation |
| `DATA_KEY_CURRENT` | The key that encrypts new values, `v1` (default) to `v9`. Must name a key that is set, or the app does not start | Unset until a rotation |
| `ROW_HASH_KEY` | Pins the ЕСТИ row-hash key (64 hex characters). Unset, it is derived from `DATA_KEY_V1` (never from the current key). While `DATA_KEY_V1` is set, any value that differs from the derived key stops the start; `scripts/print-row-hash-key.ts --yes` prints the value to pin | Unset until `DATA_KEY_V1` is to be retired |
| `OWNER_SECOND_FACTOR` | `off` lets the owner's password alone open the admin, for testing; unset or `on` asks for the authenticator app or a recovery code. Only these two values are accepted. Refused in `production` and with the prefix `aptm-p-` | Unset (on) in production; `off` on staging only |
| `ACCESS_CODE_PREFIX` | Prefix of the door-code names this environment owns: `aptm-p-` production, `aptm-s-` staging, `aptm-d-` local. Required with `SWITCHBOT_TOKEN`. On Railway it must be `aptm-p-` exactly in `production` | Set on both |
| `DOOR_CODES` | `off` pauses the door-code reconciler and the daily keypad checks (no SwitchBot call from the jobs); unset or `on` runs them. Only these two values | Unset (on); a deliberate pause only |
| `GUEST_MESSAGES` | `off` holds booking chat messages from the app. Unset or `on` allows delivery in production. | Unset (on) |
| `GUEST_LINK_CHAT` | `on` sends the first check-in link through the booking message API in production. Leave off if a Beds24 template handles links. | Unset (off) |
| `BEDS24_REFRESH_TOKEN` | Beds24 long-lived refresh token, made once from an invite code; needs `GUEST_ORIGIN` | Production: required for a clean run |
| `SWITCHBOT_TOKEN`, `SWITCHBOT_SECRET` | SwitchBot Open API credentials, set both or neither; `SWITCHBOT_TOKEN` needs `ACCESS_CODE_PREFIX` | Production: required for a clean run |
| `GUIDE_PHOTO_BUCKET`, `GUIDE_PHOTO_ENDPOINT`, `GUIDE_PHOTO_REGION`, `GUIDE_PHOTO_ACCESS_KEY_ID`, `GUIDE_PHOTO_SECRET_ACCESS_KEY` | Reference all five from the private EU bucket in that environment. For Amsterdam the app accepts `ams` from the service reference or `auto` from the credentials panel. It signs both with `auto`. Missing values or an unsupported destination disable photos. Check `guidePhotos` in the startup log. | Required for guide photos |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | The urgent-alert bot, set both or neither | Production: Telegram or email is required |
| `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO` | Verified sender and owner inbox, both required for email | Use one provider |
| `RESEND_API_KEY` | API key for Resend | Leave blank with SES |
| `ALERT_AWS_REGION`, `ALERT_AWS_ACCESS_KEY_ID`, `ALERT_AWS_SECRET_ACCESS_KEY` | Region and dedicated IAM credentials for SES or the CloudWatch heartbeat | Set all three together, leave Resend blank |
| `HEALTHCHECK_PING_URL` | HTTPS endpoint called after a clean five-minute cycle | Choose one production monitor |
| `HEALTHCHECK_CLOUDWATCH` | Set to `on` to publish the production heartbeat with the same AWS credentials | Production only, mutually exclusive with the HTTPS monitor |

An integration whose variables are unset is left out (null), never replaced by a fake: its step is skipped and logged
(`integration_not_configured`), except in production where it fails (section 7). Staging and production use different private buckets. A test (`src/platform/env.test.ts`) keeps `.env.example` naming every variable in the first of the two tables.

Variables the app does not read through `env.ts`: Railway's and the server library's own, and those only scripts and tests read.

| Variable | Purpose | Status |
|---|---|---|
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | Railway: how long the old container may keep running after SIGTERM before it is killed (section 7, "Shutdown on a deploy") | Set to `60` by the owner in Railway |
| `SERVER_SHUTDOWN_TIMEOUT` | The server library (srvx): seconds the HTTP server waits for requests in flight after SIGTERM, then closes the rest. Unset means 5. Keep it below the draining seconds | Set to `25` by the owner in Railway |
| `CI`, `TEST` | The server library turns graceful shutdown off when either is set | Never set on the service |
| `PORT` | Railway sets it; the server listens on it (3000 when unset) | System-set |
| `OWNER_EMAIL` | `pnpm owner:create` only: the owner's email address | Script only |
| `OWNER_LOGIN_DIR` | `pnpm owner:create` in tests only: where the login file goes (default `.secrets/`) | Tests only |
| `TEST_DATABASE_ADMIN_URL` | The database and end-to-end tests: the Postgres server where each run makes its own throwaway database (default: the local server) | Tests and CI |

- The data keys are also kept in the owner's password manager. Railway variables can be read in the dashboard, but a
  lost or rotated key makes every stored ID unreadable, including data needed for ЕСТИ corrections, so the copy
  outside Railway is the one that counts (O20). `pnpm owner:create` writes the owner's login material (password,
  authenticator key, recovery codes) to a file under `.secrets/` once; move it to the password manager too and
  delete the file.
- **Key ring and rotation** (decision 136). A stored value is `v<n>.<iv>.<ciphertext>` and names its own key, so several
  keys can be live at once. To rotate: (1) add `DATA_KEY_V2` (`openssl rand -hex 32`) in Railway and keep a copy in the
  password manager; (2) deploy, so every container can read both keys; (3) set `DATA_KEY_CURRENT=v2` and deploy, so new
  values are written with the new key; (4) run `pnpm data:re-encrypt --yes` (against the database's public URL with
  `?sslmode=no-verify`), which rewrites the old values under the current key in batches, prints counts only and is safe to
  run again. **Keep `DATA_KEY_V1` set** even when no value names it any more: the start still requires it, the row hashes
  come from it, and old backups still need it. Retiring it waits on `ROW_HASH_KEY` being pinned and on the start no
  longer requiring `DATA_KEY_V1` (ADR 0003). The ЕСТИ row-hash key stays derived from `DATA_KEY_V1`, never from the current key, because
  a hash cannot be re-made without the guest's ID data and a changed hash would send a false correction to ЕСТИ. Before
  `DATA_KEY_V1` could ever be retired, run `scripts/print-row-hash-key.ts --yes` and pin the printed value in
  `ROW_HASH_KEY` (a secret as strong as the key itself). The step-by-step version is in [runbook.md](runbook.md).
- **CI (P0.4 check 11):** `.github/workflows/ci.yml` runs on pushes to `master` and `release/guest-v1` and on pull
  requests. The release branch and proposed merge have separate checks. Commits that only change
  `docs/` skip it. No secrets and no deploy; every job uses the
  shared set-up in `.github/actions/setup` (pnpm from `packageManager`, Node from `.node-version`, frozen install). The
  jobs:
  - `checks`: `typecheck` (the app and `public/sw.js`, `tsconfig.sw.json`), `lint`, `lint:deps`, `prettier --check .`,
    `pnpm test:coverage` (the unit suite runs once, with coverage: it fails on any failing test and below the thresholds in
    `vitest.config.ts`; the tests get 30 s instead of 5 s under coverage because it slows the scanner's image loops),
    `pnpm build`, then `scripts/check-bundle-size.mjs`: the browser entry chunk, the script every page loads first, must
    stay within its gzip budget (164,000 bytes; 143,951 measured on 2026-12-09 after the browser schemas moved to
    `zod/mini`, 148,865 before that). The browser bundle builds its schemas with `zod/mini`; the server function validators are left out of
    it, so they keep full zod. When a change really needs more, raise the number in the same commit and say why.
  - `migrations` (full git history): the **drift gate** runs `drizzle-kit generate` and fails when it writes a file, so a
    schema change cannot land without its migration; `drizzle-kit check` verifies the migration history; the **migration
    guard** (`scripts/check-migrations.mjs`) fails a migration added by the change that drops anything (every `DROP`
    statement), renames, sets NOT NULL (also `ADD COLUMN ... NOT NULL` without a default), changes a column type, drops a
    default, adds a CHECK without `NOT VALID`, adds a column with an inline `REFERENCES`, `UNIQUE`, `PRIMARY KEY` or `CHECK`,
    drops a constraint, alters a type, adds a foreign key without `NOT VALID`, adds a `UNIQUE` or `PRIMARY KEY` constraint,
    or creates an index on an existing table, unless the file carries a `-- contract-step: <reason>` line (below). It fails
    closed: an `ALTER TABLE` clause passes only as a plain `ADD COLUMN`, a CHECK or foreign key added `NOT VALID` (each
    clause on its own), `SET DEFAULT` or `VALIDATE CONSTRAINT`. `ALTER TABLE` and indexes on a table created in the same
    migration are exempt (a `CREATE TABLE IF NOT EXISTS` of a table an earlier migration made creates nothing). It refuses
    `CONCURRENTLY`, marker or not: drizzle runs every pending migration in one transaction, where Postgres refuses it. It
    also fails any change to or deletion of a migration that already existed
    (on a pull request, one the pull request itself added still counts as added). "The change" is everything since the
    merge base on a pull request, and on a push to `master` everything since the commit of the last successful CI run on
    `master` (the job looks it up with `gh run list`, so it has `actions: read`), not since the previous tip: Railway
    deploys only green commits, so a migration in a red or cancelled run stays judged until a run passes with it. With no
    green run yet it falls back to the previous tip. And `pnpm audit --prod` runs as an advisory step that does not block.
  - `db`: a Postgres 18 service (the version Railway runs), then `pnpm test:db`.
  - `e2e`: the same service, Chromium and WebKit from Playwright, `pnpm test:e2e` (it builds first). A failed browser
    test uploads its screenshot and, with `E2E_TRACE=1` or in CI, its trace (`test/support/failure-artifacts.ts`).
    Playwright's browsers are cached by Playwright version and browser list (`.github/actions/playwright`).
  - `mrz-bench`: `pnpm bench:mrz`, the MRZ read-rate floor (22 of 24 reads on the public specimens). It is timing-sensitive
    on shared runners, so the allowance sits on the bench step (`continue-on-error`), not on the job: the step may fail
    without failing the job's check, which keeps Railway's "Wait for CI" green. The floor is enforced when the owner runs
    `pnpm bench:mrz` on an idle machine.

  The suites create their own throwaway databases and random keys and use fakes; no integration variable is set. Railway's
  `web` service has "Wait for CI" on in production and staging: it deploys a commit only after its run is green, a
  red run blocks the deploy, and a commit with no run (docs only) is skipped. Branch pushes without a pull request
  get no CI run, so run the same commands locally before pushing. Dependabot opens weekly update pull requests, minor and
  patch together and each major version apart, and proposes a release only after a 7-day cooldown (security updates
  skip it). Left as owner choices: pinning GitHub Actions by commit SHA, and making `.node-version` an exact version. The
  `migrations` job, the coverage step, the bundle check, the `mrz-bench` job and the Playwright cache are new and were
  checked locally only; their first run on GitHub is the pull request that carries them.
- **Migrations: expand, then contract** (decision 150). A deploy applies migrations first, while the old container still
  serves, and rolls back by redeploying the previous deployment; the old code must keep working against the new schema. So
  a change that removes or tightens something ships in two releases: *expand* (add the new column, table or rule, nullable
  or `NOT VALID`; write both; read the new) and, once no running code uses the old shape, *contract* (drop, rename, set NOT
  NULL). A migration that does the contract part says so on purpose with a comment in the same file,
  `-- contract-step: <why it is safe now>`, which CI checks. A new CHECK on a table that already holds rows is added `NOT
  VALID` (decision 137), and `scripts/check-constraints.sql` is run against production and staging before the deploy
  ([data-model.md](data-model.md#the-0010-constraints)). `scripts/migrate.mjs` sets a 10 s `lock_timeout`: a migration that
  cannot get its table lock fails, the old container keeps serving, and deploying again retries it. Migrations only move
  forward, so a rollback after a destructive migration needs a database restore.
- **Backups:** Railway's scheduled Postgres backups are on in production (restore steps in [runbook.md](runbook.md)).
  Retention and price are not recorded here, a restore drill into a scratch database is still to do, and
  whether backups of an EU-region database stay in the EU is an open question for Railway support. Optional proposal: a
  scheduled dump to the bucket for longer history. No longer-term export in v1 otherwise.
- **Monitoring.** The five-minute job requires an external monitor in production. Telegram and the chosen email
  provider carry alerts (section 7.5). Logs are JSON lines on stdout and stderr, found in Railway's log
  view by `requestId` or `runId`. Cost and resource use of the service and Postgres are recorded in P0.4 check 12.

## 9. Security

**Guest link.** 32 random bytes, base64url, in the path `/s/<token>`. Only its SHA-256 hash is
stored. Expires at the later of 23:59 Sofia time on the check-out day plus `links.grace_days` and the stay's check-out time (`linkExpiresAt`, decision 106); revoked on
cancellation (held while the stay's code is protected); rotated on **replace** (resend does not
change it). Failed lookups are rate-limited per client address, and the lookups a blocked address still makes are capped at a much higher rate, in memory per process (decision 121; `platform/rate-limit.ts`, used by `server/guest/open-link.ts`). Guest pages send `Referrer-Policy: same-origin` (the token never leaves the site, while the page's own calls carry the `Referer` the CSRF check needs) and `noindex`, and never return ID
data.

**Field encryption.** AES-256-GCM with `node:crypto` (synchronous, so repos map rows without awaits; decision 103),
random 96-bit IV per value. The additional data is the JSON array `[keyId, table, column, rowId]`, so a value cannot be
moved to another row or column. Stored as `v<n>.<iv>.<ciphertext>` (base64url), where the ciphertext ends with the
GCM tag; the version prefix picks the key. Keys: a ring of Railway variables, `DATA_KEY_V1` (required at startup) and
optional `DATA_KEY_V2`…`V9`, with `DATA_KEY_CURRENT` (default `v1`) naming the key that encrypts new values; rotation steps
are in section 8 and the [runbook](runbook.md). The ЕСТИ `row_hash` HMAC key is derived from `DATA_KEY_V1` with HKDF-SHA256 and
a fixed purpose string (`registration.row_hash`), so no second variable is needed, and never from the current key; `ROW_HASH_KEY`
can pin it (and must then equal the derived value while `DATA_KEY_V1` is set), which is what would let `DATA_KEY_V1` be
retired one day. Callers that never show a stay's lead name read it with `decryptName: false` (the link write-back, the
access checks, the purge and the ЕСТИ plan), so a name that cannot be decrypted does not stop them and a stay's name is
decrypted only where it is shown (decision 139). Token hashes are
SHA-256 as 64 lower-case hex characters. A failed decryption's message names the table and column, never the key or value; the row id (a UUID, not personal) travels only as an error property or log field, for debugging. List of encrypted fields:
[data-model.md](data-model.md#what-is-encrypted).

**Admin login** (decision 78). Better Auth inside the app:
- One owner account, **sign-up closed**; the database refuses a second account too. Passkey first; the
  password then a code from an authenticator app (TOTP), or a recovery code, as backup.
- The owner account is created by `pnpm owner:create` with the authenticator app already on, so the
  password never opens a session by itself, and turning the app off is disabled. Adding a passkey needs a
  sign-in from the last 10 minutes.
- **Testing switch:** `OWNER_SECOND_FACTOR=off` on a server leaves the authenticator app out of Better Auth, so
  the password alone signs in, and the admin shows a danger banner on every page. Nothing made meanwhile outlives
  the switch: sessions are signed with a secret derived from `BETTER_AUTH_SECRET` (so they fail the check once it
  is back on, and each change signs the owner out), and adding a passkey is refused (a passkey would skip the code
  later). Phone notifications and device management also pause, so a password-only session cannot enroll
  a phone or change trusted devices. The app's secret and the recovery codes stay stored, so removing the variable switches it back on with
  nothing to set up again. Meant for staging; production keeps it unset, and it is refused wherever `SWITCHBOT_TOKEN` or `BEDS24_REFRESH_TOKEN` is
  set (decision 123).
- **Sign-in rate limit** (decision 160). Better Auth's rate limit is switched on explicitly in `src/platform/auth/auth.ts`, not
  tied to `NODE_ENV`: 3 tries per 10 s per client address (`X-Real-IP` from Railway's edge) and per path, so the password
  sign-in, the authenticator code and the recovery code each have their own 3, and the library's 100 per 10 s elsewhere.
  These counts are kept in memory, per process. Per account, 10 wrong codes in a row (both kinds together) lock the second
  factor for 15 minutes from any address; that count is Better Auth's own, kept in `auth_two_factor`, so a restart does not
  clear it, and its settings are written out in `auth.ts`.
- `/api/auth/*` serves only the endpoints the owner screens use (`src/platform/auth/http-allowlist.ts`);
  the rest, such as sign-up, change password or new recovery codes, answer 404. "Trust this device" is
  refused, and a passkey must check the person (Face ID, fingerprint or PIN), because it replaces both
  the password and the code.
- **Every admin server function** checks the owner's session and second factor in `adminAuth`
  (401 or 403, never data). Needed because server functions live under `/_serverFn/*`, not `/admin`,
  so a check on the route alone would not cover them. The admin layout redirects to sign-in, but that
  only steers the pages.
- Recovery codes are kept in the owner's password manager (decision 84), next to the data keys.
- **Break-glass:** `scripts/revoke-sessions.ts --yes` deletes every session at once (sessions are rows, not cookie
  contents, so it takes effect on the next request). There is no in-app password reset by design (the allowlist above
  refuses change password); a lost password is handled in the [runbook](runbook.md).
- That every server function carries its guard is not left to review: `src/server/server-fn-guards.test.ts` and the
  all-functions end-to-end test check it (section 4, "Server function placement").

**Other.** `createCsrfMiddleware()` in `src/start.ts` checks every server function call and every
request with an unsafe method, except `/webhooks/*` (each webhook checks its own secret header). It
compares the Origin with the public origins (`BETTER_AUTH_URL`, `GUEST_ORIGIN`), because behind Railway's edge the app sees `http://`.
In order: `Sec-Fetch-Site` must be `same-origin`; without it (Safari before 16.4) the `Origin`, else the
`Referer`'s origin, must be `BETTER_AUTH_URL` or `GUEST_ORIGIN` (decision 79); a call with none of the three is
refused, GET included, because some admin GET server functions write (the ЕСТИ page); every guest server function is
POST, so the link token travels in the body and never in a URL Railway logs (a unit check in
`src/server/server-fn-guards.test.ts` keeps them so); see
`src/platform/csrf.ts`. A global function middleware (`src/platform/server-fn-errors.ts`) logs an unexpected
server function error by function name, error class, SQLSTATE and stack frames only (a validator failure is a `warn`
event, `server_fn_bad_input`) and sends the browser `Something went wrong`; `redirect()`, `notFound()` and
`OwnerAccessError` pass through. Errors raised by Start before the function's middleware chain (payload parsing,
unknown function id) keep their framework message; they contain only the caller's own input.
Every response, errors included, carries a base set of headers (`src/platform/security-headers.ts`):
HSTS, `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy` and
`Permissions-Policy` with camera, microphone and geolocation off. Nitro's route rules
used to overwrite the app's own headers on successful answers, so they now apply only to `/assets/**` and the files in
`public/` (`vite.config.ts`); everything the app answers gets its headers from `src/start.ts`.

**Content-Security-Policy (decision 110).** The full CSP is built in `src/platform/csp.ts`. The request middleware in
`src/start.ts` makes a fresh 128-bit nonce for every request and hands it to the router (`ssr: { nonce }` in
`src/router.tsx`), which puts it on every inline script. The page policy allows scripts from `'self'` and that nonce,
with no `'unsafe-inline'`, no `'strict-dynamic'` and no inline styles; answers that are not HTML pages (server
functions, `/api/auth`, webhooks, `/healthz`) get `default-src 'none'`. A page that needs more adds sources in `ROUTE_EXTRAS`
in `csp.ts`; extras only add to the base policy. Routes must not set a CSP themselves. The check-in page adds
`script-src 'wasm-unsafe-eval'` and sends `Permissions-Policy: camera=(self)` (its path is matched in any case, as the
router does); `img-src`, `worker-src` and `connect-src` stay as on every page (the camera shows through
`video.srcObject`, tesseract `workerBlobURL: false`, no `blob:`). The pages have no `unsafe-eval`, so browser code that
uses zod needs no care: `src/platform/zod-jitless.ts` sets `z.config({ jitless: true })` and is the first import of `src/start.ts` and `src/router.tsx`, the two files Start's client entry evaluates first, so it runs before any schema is built (`test/e2e/zod-csp.e2e.test.ts` fails if a page's zod probes `new Function`). The browser bundle uses `zod/mini` (the route `validateSearch` schemas and `zod-jitless.ts`); the server function validators are left out of the browser build, so they keep full zod. A test asserts `connect-src 'self'` (`test/e2e/csp.e2e.test.ts`). Webhook secret compared in constant time; payloads never stored. Audit log
for viewing, entering or editing guest data, ЕСТИ exports and discarded batches, released access, "code not working"
presses, revoked codes, revoked links, new door codes, shown lockbox codes, changed access points, time overrides, no-show and left-early marks,
erased guest data, replaced links, acknowledged alerts and settings changes (decision 114). Logs and alerts never hold ID data,
PINs, tokens or MRZ text. Required secrets checked at startup. Dependencies pinned.

## 10. Testing strategy

Pragmatic TDD: tests first for the risky logic. Coverage target 80% for `modules`, `flows`,
`integrations` and `shared`; UI is covered by E2E and screenshots. The CI floor today is lower (41% statements, branches
and lines, 37% functions, `pnpm test:coverage`, the unit suite alone) and goes up as the gaps close. Tests use fakes, not mocks, and an injected clock
(`now` is a parameter, never `new Date()` in a rule); no sleeps and no real network.

| Level | What | Tool |
|---|---|---|
| Unit (tests first) | Door-code timing (incl. the start-time clamp and late-booking alert), wanted/diff, grant transitions (incl. capped deletes, revoke unverified, held grants beside their replacement, PIN reuse); `apply-booking` incl. room 761531, room moves, `new`, `noShow`, and a failed apply that a later webhook or pull with the same `modifiedTime` applies; protected link hold; ЕСТИ rows, CSV escaping, NEW/UPD/DEL, corrections due; check-in validation per citizenship; MRZ mapping, century, countries, ЕГН; tokens and encryption; alerts carry no personal data | Vitest |
| Integration | `repo.ts` files and flows against a real local Postgres with fake adapters: `*.db.test.ts`, one throwaway database per run, real migrations applied (`test/support/test-database.ts`; server from `TEST_DATABASE_ADMIN_URL`, default the local one). Files run one at a time. A test gets 20 s and a hook 30 s by default (`vitest.db.config.ts`), and a test that needs more says so and why. At the start the setup drops leftover `apt_manager_test_<pid>_<ms>` databases older than 6 hours that nobody is connected to. The race tests count lock waiters of their own database only, through `test/support/advisory-waiters.ts` | Vitest, `pnpm test:db` (`vitest.db.config.ts`) |
| Contract (built) | One suite per vendor port that has a fake in `test/contracts/` (access provider, booking source, guest messenger, notifier; the ЕСТИ CSV channel has no vendor call and no fake, so its own tests cover it), run over the in-memory fake **and** the real adapter on replayed vendor exchanges (`test/fixtures/<vendor>/exchanges.ts`, handwritten from the vendors' docs; a file in `recorded/` with the same name overrides it). A case that passes for one and fails for the other is drift, and the fakes are what the flow tests trust. The fakes reuse the adapters' validators (SwitchBot request rules, Beds24 validators), so they cannot accept what the real API refuses. Some facts are still guesses marked `guessed:` until a recording confirms them | Vitest (`test/contracts/**` is in `vitest.config.ts`); `pnpm record:<vendor>` refreshes the fixtures |
| MRZ | Parser and mapping on specimen lines; OCR on specimen images; the read rate of the real reader in headless Chromium on the public specimens and degraded variants of them (22 of 24 reads, no misread, no wrong date of issue); real phone photos by hand, never committed | Vitest, `pnpm bench:mrz` (CI's `mrz-bench` job, which reports but does not block), manual |
| E2E (built) | The production build (`.output`) started against a throwaway database with the owner account in it, tested over HTTP and in Chromium and WebKit: admin login with passkey and TOTP, CSRF, security headers, the service worker and offline pages, and a clean shutdown on SIGTERM (`test/e2e/`, `test/support/server-global-setup.ts`) | Vitest + Playwright, `pnpm test:e2e` (builds first; `vitest.e2e.config.ts`) |
| E2E (to build) | Open link → check-in → code shown → guide → report problem; check-in CSP header; 320/768/1024/1440 px screenshots; axe; keyboard; reduced motion | Playwright |
| Import rules | Layers, module doors, cycles, scanner libraries (section 6) | `pnpm lint:deps` |
| Guards | Every server function and server route is guarded or listed with a reason; guest function ids match the frozen list; the service worker's saveable-page list matches the server's; the schema and the migrations agree; `.env.example` names every variable; the privacy notice's words match their fingerprint, so a change to them forces a decision on the notice version (`privacy-notice.test.ts`) | Vitest (`server-fn-guards`, `function-ids`, `service-worker-lists`, `env`, `privacy-notice` tests), CI `migrations` job |

**Refreshing the contract fixtures** (`record:switchbot`, `record:beds24`, `record:telegram`, `record:resend`). Each script runs
the real adapter through a recording `fetch` and writes redacted exchanges to `test/fixtures/<vendor>/recorded/<name>.json`.
SwitchBot, Telegram and Resend use the **staging** credentials: run them as
`railway run --environment staging pnpm record:<vendor>`. They refuse to run when `RAILWAY_ENVIRONMENT_NAME` is
`production` or unset, when the code prefix is the production one, or when a needed variable is missing
(`scripts/record/guard.ts`). Beds24 has one account, the live one, and staging has no Beds24 token, so `record:beds24`
always reads the **live** account: it refuses to start without `--live-account` and labels its files `live-account`. It is
read-only by default and never sends a real message; `--probe-message-refusal` adds one message to a booking id that does
not exist, to record the refusal. `record:switchbot --with-writes` creates and deletes one test code on the first keypad
(valid for 15 minutes, and deleted on the way out even when a step fails; a warning names it if that delete fails too),
and `record:telegram` and `record:resend` send short test messages to the staging chat and inbox. `--dry-run` makes the calls and checks but writes nothing. Credentials, chat and booking ids, names and
tokens are redacted, and a leak check refuses to write anything if one value survives. After a run, `pnpm test`
(`recordings.contract.test.ts` checks every file has the name of an exchange the suites use) and the contract suites show
whether the real replies still match what the fakes do; commit the new files.

Phase 0 proof tests (real keypad, real Beds24 account, scan test page on the owner's phone, stack
spike, ЕСТИ CSV proof) come before Phase 1; their findings update this document.

## 11. Open questions

| # | Question | Affects |
|---|---|---|
| 1 | Does SwitchBot keyList show `timeLimit` codes on the owner's keypads, and does a listed code always open the door? How reliable are createKey and deleteKey there? Past start time accepted? A listed PIN reusable? Do expired codes vanish by themselves? Codes per keypad? Does deleting in the SwitchBot app work when `deleteKey` does not? | Reconciler confirm, PIN reuse, cleanup |
| 2 | Does writing info items need `bookings-personal` write scope? | Invite-code scopes |
| 3 | Real V2 webhook payload: names present? Retry cadence? Credit cost per call? | Webhook schema, pull interval |
| 4 | Does `modifiedFrom` return past and cancelled bookings? Does a date change keep the booking id on every channel? | Pull query |
| 5 | Is 761531 set to "First Available Dependency Room"? Does a Booking.com modification re-run assignment? Does a booking held in 761531 block A10 and A11 on Airbnb and Vrbo? | Virtual room, overbooking |
| 6 | Does Beds24 status `new` mean booked? Which status do real channel imports carry? | Link creation (treated as booked until answered) |
| 7 | Can the app see that the Auto Action sent the link? Until then admin shows "written" and "opened" | Admin status |
| 8 | ~~Is Cloudflare Access Independent MFA on the free plan?~~ No longer relevant: Better Auth (decision 78) | — |
| 9 | ~~Is `waitUntil` usable? Is the Workers rate-limiting binding available?~~ No longer relevant on Railway: the process stays alive, and the 5-minute job does the follow-up work. Rate limit for failed guest-link lookups: in memory per process (decision 121) | Webhook, rate limits |
| 10 | tesseract.js 7 CSP needs; camera in the Airbnb and Booking.com in-app browsers; offline pages there and in Safari after 7 days without a visit | Document scan, offline |
| 11 | Whether Railway database backups stay in the EU | Deploy |
| 12 | Building entrance access method; one lockbox per building or per apartment | Access points |
| 13 | Check-in and check-out times | Code windows |
| 14 | ЕСТИ questions (children, BG/EU fields, place ids, how UPD and DEL are matched, room moves, price) | [data-model.md](data-model.md#open-questions) |
| 15 | Do API info-item writes fire a Beds24 webhook? What does an Auto Action do when switched on for bookings that already meet its conditions? | Loop safety, cut-over |
