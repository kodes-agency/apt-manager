# Architecture

Status: agreed direction for v1, 2026-11-22, revised after the doc review the same day. Scope: the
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
> alerts with the Telegram and Resend notifiers, the daily purge, the composition root (`src/container.ts`), and
> the guest and owner screens built so far (sections 4 and 7), including the live document scanner on the check-in page.
> CI is written (`.github/workflows/ci.yml`) but has never run: there is no GitHub remote yet. **Planned, not built:**
> the Railway bucket and `sharp` (P0.4 check 4), the external job monitor (check 13; the
> adapter `integrations/healthcheck` exists) and backups (check 14); problem photos and media have only
> their tables. Problem reports are built without photos (section 7.5), and the guidebook without media (section 7.7).

**Assumption** marks a choice not yet confirmed by the owner or a test. Uncertain outside facts
are in [Open questions](#11-open-questions).

## 1. Principles

1. **One app, one service**: guest pages, admin, webhooks and scheduled jobs run in one Node process on Railway.
2. **Beds24 is the hub.** The app reads bookings and writes back one thing: the guest link.
3. **Converge, don't chain.** Jobs compare what should be true with what is true and fix the
   difference. Nothing depends on a single webhook or SwitchBot reply arriving, and a failed step
   is never recorded as done.
4. **Rules are pure TypeScript** with tests. Vendor code sits behind five small interfaces.
5. **Light seams only**: no organizations, roles or plans; apartments are rows, not constants.
6. **Collect only what the law needs**: no email, phone, document photos or surveys. Airbnb's
   rules for bookings from 2026-11-20 apply to every channel.

## 2. Stack

| Concern | Choice | Notes |
|---|---|---|
| Framework | TanStack Start 1.x (React, TypeScript) | Exact versions pinned |
| Hosting | Railway: project `apt-manager`, environment `production`, region `europe-west4` (Netherlands). Service `web` is TanStack Start built for Node (Nitro), built by Railpack on Node 22 with pnpm pinned in `packageManager`; one replica, always on | Decision 78. Start `pnpm start`; health check `/healthz` (200 when Postgres answers). Service settings live in Railway: `railway.json` is no longer read |
| Database | Railway Postgres 18 with a volume, same project and region; the app reaches it over the private network (`DATABASE_URL`) | `src/platform/env.ts` refuses a database URL that is not local, not Railway-private and without an encrypting `sslmode` |
| Files | **Planned (P0.4 check 4):** a Railway bucket (S3-compatible, EU); photo thumbnails made with `sharp` on the server | Uploads go through the app, no presigned URLs. Videos are served with byte ranges. Not built yet |
| Database access | Drizzle (`drizzle-orm/node-postgres`, exact version pinned) over a `pg` pool (`src/platform/db/client.ts`); multi-row writes in a real `db.transaction()`. The pool sets `statement_timeout` 30 s, `query_timeout` 45 s, `idle_in_transaction_session_timeout` 60 s (the longest legitimate idle stretch is the Beds24 link write under the stay's lock, about 10 s), TCP keep-alive and `application_name`; no global `lock_timeout` (flows set their own) | Postgres has real transactions, so the D1 batch workaround is gone. Tables live next to their module (section 4) |
| Migrations | `drizzle-kit generate`, SQL committed in `drizzle/`; `pnpm db:migrate` runs as Railway's **pre-deploy command** | A failed migration stops the deploy, and the old container keeps serving |
| Scheduled work | croner 10 in the web service (UTC), started by a Nitro plugin, each run behind a Postgres lease in `job_lease` (P0.4 check 3, done) | `src/flows/scheduled/schedules.ts` lists each cron and its flows |
| Admin login | Better Auth in the app: one owner account, passkey first, authenticator app (TOTP) backup, sign-up closed (decision 78) | [Section 9](#9-security) |
| Alerts | Telegram Bot API (urgent) and Resend email, behind the `Notifier` port (`integrations/telegram`, `integrations/resend`, built); an external monitor for the jobs (`integrations/healthcheck` pings it) | The notifiers are built; the monitor account and the live bot are set up in P0.4 checks 8 and 13 |
| Validation | Zod at every boundary | Forms, server functions, webhooks, vendor replies, settings |
| Document scan | Live guided in-page scanner reading only the MRZ code lines (tesseract.js + Doubango `mrz.traineddata` + `mrz` parser; spike in `spikes/mrz-scan`, decision 77) | On the phone, lazy-loaded |
| Offline | Hand-written service worker (`public/sw.js`, P0.4 check 10); an IndexedDB outbox for guest saves is planned, not built | `vite-plugin-pwa` does not build with TanStack Start today. Saves allowlisted guest pages only (network first; the saved copy with no connection, a 5xx, a 429 or no answer within 4 s; a 403, 404 or 410 deletes it, a 429 never does; check-in pages are never saved; a stay's saved pages are pruned together, 30 days after the last refresh of any of them from the network, by an explicit `x-saved-at` stamp) and built files (cache first); byte-range requests untouched. Guest pages call `saveForOffline()` so the first visit is kept too. Admin pages, auth answers and server function results carry `Cache-Control: no-store` |
| Field encryption and tokens | AES-256-GCM (`node:crypto`, synchronous) with the key `DATA_KEY_V1`; SHA-256 token hashes as lower-case hex (`src/platform/crypto/`) | [Section 9](#9-security) |
| Import rules | dependency-cruiser, `pnpm lint:deps` (`.dependency-cruiser.cjs`) | [Section 6](#6-import-rules) |
| Tests | Vitest (unit, and `*.db.test.ts` against a local Postgres), an HTTP end-to-end suite on the production build, Playwright for browser pieces, axe | [Section 10](#10-testing-strategy). CI (`.github/workflows/ci.yml`, P0.4 check 11) runs once per commit on pushes to `master` and on pull requests; docs-only commits skip it |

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

  Beds24 Auto Action sends the GUESTLINK text in the Airbnb / Booking.com / Vrbo chat.
  The owner downloads the ЕСТИ CSV from admin and uploads it in the ЕСТИ portal.
```

One host name serves the guest pages, the admin and the Beds24 webhook. The admin is told apart by path
(`/admin`) and protected by Better Auth, not by a separate host. For now it runs on the Railway-generated domain;
the custom domain is not chosen yet (O15). Passkeys are bound to the host name, so a new domain means registering
the passkey again. Whether the admin moves to its own host name later is open.

## 4. Folder layout

One package, organised by business area. Route file names follow TanStack Router conventions;
check exact names when scaffolding. The tree shows the target layout; files marked *(built)* exist today, and
the rest arrives with phase 1.

```text
apt-manager/
├── src/
│   ├── start.ts                  (built) Global middleware: createCsrfMiddleware(), security headers, a fresh CSP nonce per request, generic server function errors
│   ├── router.tsx                (built) Router setup
│   ├── container.ts              (built) Composition root: builds the real adapters from env, and none for an integration without its variables (`container-config.ts`
│   │                             reads and checks the settings it needs). There is no server.ts:
│   │                             Nitro is the server entry, and a Nitro plugin starts the scheduled jobs
│   ├── routes/                   File routes. Thin: validate, call a flow or module, render
│   │   ├── __root.tsx            HTML shell, fonts, theme
│   │   ├── index.tsx             (built) Public landing: "open the link from your booking chat"
│   │   ├── licences.tsx          (built) Open-source notices (tesseract.js Apache-2.0, Doubango BSD-3)
│   │   ├── offline-check.tsx     (built) Page the offline checks use to test the service worker
│   │   ├── admin_.ui.tsx         (built) Design-system gallery at /admin/ui (its parts are in `-ui-gallery/`)
│   │   ├── healthz.ts            (built) Railway health check: 200 when Postgres answers
│   │   ├── api/auth/$.ts         (built) Better Auth endpoints, only those in platform/auth/http-allowlist.ts
│   │   ├── s.$token/             Guest app, one stay per link (page parts in `-check-in/` and `-guest/`)
│   │   │   ├── route.tsx         (built) Resolves the token; layout, language switch, navigation
│   │   │   ├── index.tsx         (built) Home: the next step for this stage of the stay
│   │   │   ├── check-in.tsx      (built) Guests (lead guest first, others added later), house rules, privacy notice, the live document scan (`-check-in/scanner/`)
│   │   │   ├── access.tsx        (built) Door code, "code not working?" with night contact number, lockbox fallback, entrance instructions
│   │   │   ├── guides.$slug.tsx  (built) One guide in the welcome-book design, saved for offline. The guides open at
│   │   │   │                     this stage are listed on the home page and linked from the access page, so there is no
│   │   │   │                     guides index page
│   │   │   ├── report.tsx        (built) Report a problem (no photo yet): category tiles, text, send; this stay's
│   │   │   │                     reports; the phone's waiting outbox (`-guest/ReportPage.tsx`, `report-outbox.ts`)
│   │   │   └── m.$mediaId.ts     Planned: server route, media for this stay (checks visibility, byte ranges)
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
│   │   │   └── media.$mediaId.ts Planned: server route, any media, owner only
│   │   ├── -guides/              (built) The guest guide components (GuideView, blocks, home shelf, access links,
│   │   │                         EN/BG messages), shared by the guest page and the admin preview
│   │   └── webhooks/
│   │       └── beds24.ts         (built) Server route: Beds24 booking webhook
│   ├── server/                   (built) Server functions the pages call (decision 122): guest/ (opens the link first) and
│   │                             admin/ (adminAuth first); validate, call one flow, return a plain view object
│   ├── flows/                    (built) Use cases spanning modules, one file each (section 7): apply-booking,
│   │                             pull-bookings, write-back-links, submit-check-in, release-access,
│   │                             reconcile-access, send-code-message, new-door-code, export-esti,
│   │                             run-alert-checks, raise-alerts, deliver-alerts, purge-expired, erase-guest-data,
│   │                             resolve-alert, lockbox-change-alerts, send-test-alert, esti-due-rule (a NEW row goes in
│   │                             a file from its arrival day; assumption, [data-model.md](data-model.md) open question 17), beds24-owner-alerts (incl. near-stay-changed, raised from apply-booking's
│   │                             result), and the admin and guest loaders; scheduled/ lists each cron with its flows and
│   │                             starts them (5-minute, pull and daily jobs, Nitro plugin; `run-now.ts` runs the door-code reconcile and the alert delivery at once after a guest action, under the 5-minute job's lease). `report-problem` (guest
│   │                             report + its urgent alert, one transaction) and `problem-admin` (list, audited read, resolve).
│   │                             `guest-guides` (the stage of a stay, the guides open at it, one guide by its address)
│   ├── modules/                  Business areas; each exposes index.ts only. Each area owns its tables in
│   │                             <area>/schema.ts (built for all areas listed here that have tables). Built:
│   │                             index.ts, model/ (pure rules), schema.ts and repo.ts in access, alerts, audit, check-in,
│   │                             guest-links, guides, problems, registration, settings and stays. Media has a
│   │                             schema only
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
│   │   ├── alerts/               Alert kinds, dedupe, delivery, job health; Notifier port
│   │   ├── media/                Media rows, upload rules; MediaStore port
│   │   ├── settings/             Typed settings with Zod schemas and defaults
│   │   └── audit/                Append-only audit log
│   ├── integrations/             Adapters at external seams; vendor code lives only here
│   │   ├── beds24/               BookingSource: token cache, GET /bookings, POST info item, webhook parse;
│   │   │                         `send-code-message.ts` sends the door code in the platform chat (decision 94;
│   │   │                         mechanism tested in P0.2)
│   │   ├── switchbot/            AccessProvider: request signing, createKey, deleteKey, keyList, status
│   │   ├── esti-csv/             (built) RegistrationChannel: ЕСТИ CSV writer
│   │   ├── telegram/             (built) Notifier for urgent alerts
│   │   ├── resend/               (built) Notifier for email
│   │   ├── healthcheck/          (built) Pings the external job monitor
│   │   ├── bucket/               Planned: MediaStore on the Railway bucket (S3-compatible), photo thumbnails with sharp
│   │   └── fakes/                In-memory version of every seam for tests and local dev
│   ├── platform/                 Shared plumbing for the Node service, no business rules
│   │   ├── env.ts                (built) Typed environment variables, parsed once at first use; names the bad variables, never their values
│   │   ├── db/                   (built) Drizzle client over a pg pool, transaction helper, Better Auth tables (auth-schema.ts), job lease table (schema.ts), shared column helpers
│   │   ├── crypto/               (built) Field encryption with `DATA_KEY_V1` (AES-256-GCM, versioned `v1.<iv>.<ciphertext>`), key derivation (HKDF), token hashing, constant-time compare
│   │   ├── auth/                 (built) Better Auth instance, adminAuth middleware (owner session + second factor), owner set-up, /api/auth allowlist
│   │   ├── csrf.ts, security-headers.ts, csp.ts   (built) Rules used by start.ts and vite.config.ts; csp.ts builds each page's Content-Security-Policy
│   │   ├── server-fn-errors.ts   (built) Global server function middleware: logs an unexpected error without its message and sends the browser a generic one
│   │   ├── rate-limit.ts         (built) In-memory failure counter per client address (decision 121)
│   │   ├── http.ts               fetch with timeout, retry, redacted logging
│   │   ├── log.ts                (built) Structured logger with redaction (no console.log in app code)
│   │   └── jobs/                 (built) Scheduler (croner), runJob and the Postgres job lease, so overlapping runs skip
│   ├── shared/                   (built) Pure helpers, no imports from the rest of src: `result.ts` (Result), `ids.ts`
│   │                             (row id patterns, stay short id), `sofia-time.ts`, `age.ts`, `countries.ts`, `egn.ts`,
│   │                             `esti-limits.ts` (ЕСТИ field limits, formula-start check)
│   ├── ui/                       (built) Design system: tokens, fonts, components, the EN/BG message helper
│   │                             (i18n.ts: one typed catalogue per page, pickLocale), Sofia date formatting. Presentation
│   │                             only: imports no routes, flows, modules or platform. Gallery at /admin/ui
│   └── pwa/                      (built) saveForOffline (registers the worker, saves the page); the problem-report
│                                 outbox (`problem-outbox.ts` rules, `problem-outbox-idb.ts` IndexedDB store). Planned: manifest
├── public/
│   ├── sw.js                     The service worker, plain JavaScript served as-is
│   ├── ocr/                      (built) Self-hosted tesseract worker, core and mrz.traineddata in versioned folders
│   │                             (`tesseract-7.0.0/`, `mrz-1e7adfe/`), served with an immutable cache header (`vite.config.ts`)
│   ├── notices/                  (built) Licence texts of the libraries the scanner and fonts ship, linked from /licences
│   └── icons/                    Planned
├── drizzle/                      Generated SQL migrations (committed), applied by `pnpm db:migrate`
├── test/
│   ├── db/                       (built) Schema tests against a throwaway Postgres (`pnpm test:db`)
│   ├── e2e/                      (built) HTTP and browser tests against the production build: admin login, offline pages,
│   │                             CSP headers (later: guest path, screenshots, axe)
│   ├── support/                  (built) test-database.ts (throwaway Postgres), global setups, cookie jar, TOTP helper
│   └── fixtures/                 Recorded Beds24 and SwitchBot replies, MRZ specimen images
├── scripts/                      (built) create-owner.ts (`pnpm owner:create`); later beds24-setup (invite code → refresh token), seed
├── spikes/                       Throwaway experiments (mrz-scan, beds24-api); not deployed, not checked by lint:deps
├── .github/workflows/ci.yml      (built, never run) CI: checks and build, database tests, end-to-end tests; no GitHub remote yet
├── .dependency-cruiser.cjs       (built) Import rules from section 6
├── .railwayignore                What `railway up` leaves out of the upload (spikes, docs, secrets)
├── vite.config.ts                TanStack Start + Nitro (Node build); registers the scheduler plugin
├── drizzle.config.ts
├── vitest.config.ts, vitest.db.config.ts, vitest.e2e.config.ts   Unit, database and end-to-end runs
└── package.json
```

Real document photos used to test the scanner never enter the repository; only public specimen
images do.

**Inside one module** (example: `modules/access/`):

| Path | Holds |
|---|---|
| `index.ts` | The only file other code may import |
| `model/` | Types and pure rules: `grant-state.ts`, `timing.ts`, `pin.ts`, `desired.ts`, `diff.ts`. No I/O; the time is passed in. Other modules keep theirs here too (`stays/model/apply.ts`, `check-in/model/required-fields.ts`) |
| `provider.ts` | The `AccessProvider` interface (the external seam) |
| `repo.ts` | Postgres queries for this area (Drizzle). Concrete, not an interface; exported from `index.ts` so flows use it through the module door (decision 117); tested against a local Postgres (`*.db.test.ts`) |
| `schema.ts` | Drizzle tables owned by this area. May import another module's `schema.ts` (foreign keys), nothing else of it. `drizzle.config.ts` makes `drizzle-kit` read every `src/modules/*/schema.ts` |
| `server.ts`, `components/` | Not used (decision 122): server functions live in `src/server/guest` and `src/server/admin`, and page components in the route folders (`-check-in/`, `-stay/`, `-ops/`) and `src/ui` |
| `*.test.ts` | Tests next to the code |

Flows receive adapters as arguments from `container.ts`, so tests pass fakes. Adapters never
throw across the seam; they return a `Result` with a typed error.

## 5. Interfaces at external seams

Only things with outside I/O get an interface. Each lives in the module that uses it.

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

// modules/alerts/notifier.ts — Telegram and email
interface Notifier {
  readonly channel: 'telegram' | 'email'
  send(m: { title: string; text: string; urgency: 'urgent' | 'normal'; adminUrl?: string }): Promise<Result<void, NotifyError>>
}
// title and text never hold names, ID data, PINs or report text (tested).

// modules/media/store.ts — Railway bucket (S3-compatible)
interface MediaStore {
  put(key: string, body: ReadableStream, meta: { contentType: string; size: number }): Promise<Result<void, MediaError>>
  get(key: string, opts?: { range?: Headers; onlyIf?: Headers }): Promise<Result<{
    body: ReadableStream | null; contentType: string; size: number; etag: string
    range?: { offset: number; length: number }                 // set for a 206 reply
  } | null, MediaError>>
  thumbnail(key: string, width: number): Promise<Result<{ body: ReadableStream; contentType: string } | null, MediaError>> // photos only
  delete(key: string): Promise<Result<void, MediaError>>
}
```

The media routes pass the request's `Range` and conditional headers to `get` and answer 206 with
`Content-Range` and `Accept-Ranges: bytes`, so videos seek and play on iOS. The service worker
passes range requests straight to the network.

## 6. Import rules

Layers: `routes/` → `flows/` → `modules/*/index.ts` → `platform/`, `shared/`.
`integrations/` implement module ports and are wired in `container.ts`; `src/start.ts` and `vite.config.ts` use `platform/`.

`pnpm lint:deps` runs dependency-cruiser (`.dependency-cruiser.cjs`) over `src/`, with the `#/*` alias resolved
from `tsconfig.json`. Type-only imports count. Spikes, `node_modules`, `.output` and the generated route tree are
not checked. `ci.yml` runs it (not run yet, section 8). These rules are errors:

| Rule | What it stops |
|---|---|
| `no-circular` | Import cycles |
| `modules-only-through-index` | Code outside `src/modules/<x>/` importing anything in it except `index.ts` |
| `modules-not-into-other-modules-internals` | A module reaching into another module's files; it goes through that module's `index.ts` |
| `module-schema-only-to-foreign-schema` | The one agreed exception: a module's `schema.ts` may import another module's `schema.ts` (foreign keys), and nothing else of it |
| `platform-is-below-the-business-code` | `platform/` importing `modules`, `flows`, `routes` or `integrations` |
| `shared-imports-nothing-from-src-outside-shared` | `shared/` importing anything in `src/` outside `shared/` (pure helpers) |
| `modules-not-up-the-stack` | A module importing `flows`, `integrations` or `routes` |
| `integrations-not-up-the-stack` | An integration importing `flows` or `routes` |
| `scanner-libraries-only-in-mrz-module` | `tesseract.js` or `mrz` imported from anywhere but `src/modules/mrz/` |
| `scanner-libraries-dynamic-import-only` | A static `import` of those two packages, even inside `src/modules/mrz/` |

Two more rules only warn: `not-to-unresolvable` (an import that does not resolve) and `no-orphans` (a source
file nothing imports; route files, tests, `start.ts`, `router.tsx`, the Nitro plugin and `.d.ts` files are left
out because the framework loads them).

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
expiry). Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` to about 60 in Railway so a run in flight can finish (an owner
setting, not code). Every run goes through `runJob`
(`src/platform/jobs/`): it takes the job's lease in `job_lease` first and is skipped while another run holds it,
also across containers (Railway runs the old and the new one side by side during a deploy). Runs log `job_done`,
`job_skipped` or `job_failed`. Each job writes `last_success` to `integration_state` when it finishes cleanly
(phase 1).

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

### 7.1 Beds24 sync and link write-back

1. **Webhook.** Beds24 POSTs the V2 booking (`twoWithPersonalData`) to `/webhooks/beds24` on the
   guest host with a long random secret in a custom header (wrong secret: 401). Zod parses it,
   allowing unknown fields (the schema is marked Alpha); a body that cannot be parsed gets 400, since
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
| Sub-status `noShow` | ЕСТИ rows void, or DEL if exported. When Beds24 later clears the no-show, only a no-show it set itself (`no_show_by` = `beds24`) is cleared; the owner's "did not arrive" mark stays (decision 112) |
| Dates changed | New check-in/out times; codes replaced (7.3: same PIN where possible, protected rule applies); ЕСТИ UPD if exported; link expiry moves |
| Room changed (761531 → A10/A11, A10 ↔ A11) | Codes follow the real room: old room's code revoked or held, new room's code planned; ЕСТИ: DEL for the old place and NEW for the new one if exported, otherwise void + NEW (**assumption**) |
| Cancelled → confirmed | Stay confirmed; new link. A stay whose personal data was purged takes its lead name and OTA reference back only here: any other message leaves a purged stay's lead name and OTA reference empty (the pull re-applies readable bookings while an unreadable one holds its cursor). The reinstatement also reopens the check-in, including the privacy confirmation, and takes the stay's check-in lock before the stay row, the same order as the purge |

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

The owner sets up the Auto Action: Trigger Booking, Immediate, Status Confirmed and New (one Auto
Action if the status filter takes both, otherwise two), Any Booking Info Code = `GUESTLINK`, Send
Message = Booking API/Smart Email, `[BOOKINGINFOCODETEXT:GUESTLINK]` in both the Plain text and
HTML boxes. Until the guidebook ships (phase 2), the text also carries directions and Wi-Fi (no
lockbox code).

**Resend link** reads the current link back from the booking's `GUESTLINK` info item
(`getBooking` → `guestLinkItem.text`) and shows it with a ready English or Bulgarian message for the
owner to paste into the platform chat. The link does not change. **Replace link** rotates the token
(the old link stops working, revoke reason `rotated`, audited), updates the same info item and
shows the new link with the same ready message. Auto Actions fire once per booking, so Beds24 will
not resend by itself.

### 7.2 Check-in (with on-device document scan)

1. `openGuestLink` (`src/flows/open-guest-link.ts`) checks the token's shape, finds the link by the token's hash,
   rejects expired or revoked links with one generic answer, records the open, and counts refusals per client
   address (decision 121).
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
   scanner (decision 77; spike in `spikes/mrz-scan`). It loads the `mrz` module and self-hosted OCR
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
4. House rules: the English and Bulgarian text from the `checkin.house_rules` setting; acceptance
   records its version and the time (decision 71), and is required to submit check-in
   (decision 89; the owner's release access stays the alternative way in).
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
   completes the check-in; the next ЕСТИ plan gives them NEW rows. The arrival-day ЕСТИ reminder (7.4) includes it.

### 7.3 Door codes and the reconciler

Settings keys and defaults: [data-model.md, Settings](data-model.md#settings-and-places).

| Rule | Value |
|---|---|
| A code is wanted when | Stay confirmed, apartment assigned, not checked out, and (now ≥ check-in time − `access.lead_hours`, or check-in completed, or access released) |
| Valid window | Check-in time → check-out time (`timeLimit` code). A create or resend after the start time uses the next full minute as the start (`timing.ts`); P0.1 step 13 checks whether SwitchBot needs this |
| Guest sees the code | Check-in completed (lead guest confirmed, house rules accepted; decisions 81, 89) or released, and code confirmed. "Confirmed" means listed in the keypad's key list: necessary, not proof that the keypad accepts it. No arrival-day gate, so the phone keeps it offline |
| Directions before check-in | Access points have `show_from` = `always`, `after_check_in` or `arrival_day`. Directions and entrance instructions use `always`, so the guest sees them from the first visit (decision 97). Any code on an access point shows only after check-in |
| Access page | Network-first: online, it always fetches the current code; offline, it shows the cached one. A "your code has changed" banner shows when the code differs from the one the phone last saw. A hint suggests saving the code. The code is also sent in the platform chat through Beds24 once check-in is complete and the code is confirmed (decision 94; mechanism tested in P0.2) |
| Not confirmed in time | Urgent alert at the later of arrival − `access.alert_hours` and first create + `access.late_alert_minutes`. "Arrival" is the check-in time, and "first create" is when the grant row was created (provisional, phase 1.1 question 13). This is separate from the late-booking delay for link and check-in alerts (7.5) |
| Fallback | Still not confirmed: the lockbox code shows from the arrival day (Sofia time) to guests who completed check-in or were released, until check-out, plus urgent alert. A Booking.com stay still unplaced (no apartment) shows "we are confirming your apartment; the host will message you", with no code and no lockbox code (decision 82). Right after a check-in, a code still planned or being created (or no code at all yet, when the reconcile has not reached the stay) holds the lockbox back for 3 minutes (`FRESH_CHECK_IN_GRACE_MINUTES`): the run-now reconcile creates it at once and one follow-up about a minute later confirms it, while the page shows "being prepared" and re-checks every 30 seconds |
| "Code not working?" | From the arrival day, inside the code window: shows the lockbox code and instructions, urgent alert, audit entry. The screen also shows the night contact number (`contact.emergency_phone`), saved on the phone with the access page so it shows offline; revealing the lockbox code still needs a connection (decision 80). From the arrival day the access page also shows the night contact as a call link, and a line about writing to the host in the booking chat, when no door code shows yet (before check-in, or while the code is prepared); before the arrival day nothing is added. A blocked address (decision 121) gets a 429 with `Retry-After: 900` from the guest layout, a dead link a 404 |
| Protected code | Already shown, and now is between check-in − `access.protect_hours` and check-out. Never revoked automatically: held together with the guest link, urgent alert with a "Revoke now" button (revokes both). Only if its window overlaps another confirmed stay on that door does the alert repeat until resolved and get pinned at the top of "needs attention". A "Revoke now" the owner pressed is not planned again by the reconciler |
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

1. The ЕСТИ page lists pending rows per apartment, with blockers: unassigned room, ЕСТИ place id
   missing. "Guests missing" is not a blocker: the guests already confirmed are exported.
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
4. The owner uploads it in the ЕСТИ portal, then clicks **Mark submitted**, or **Discard batch**
   (rows go back to pending).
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
  keeps failing (`sync_failing`, once: only when no pull has succeeded for 30 minutes, two missed 15-minute pulls, or, with no success on record, when the first failure is 30 minutes old), a stay arriving within that time with no written guest link (`link_missing`) and
  an apartment with no active access point for such a stay (`no_access_point`) → Telegram and email. Normal → email. An urgent alert goes
  to both channels at once; each channel is retried on its own, so a Telegram failure does not hold back the
  email. If both fail, admin shows a banner. The alerts module alone decides severity from the facts other
  modules report (decision 105); `access` and `guest-links` carry no urgency of their own. **Repeats**, both every
  `alerts.repeat_minutes` (10–15) on Telegram, or by email when Telegram is not configured, then at most every 30 minutes
  (never on both, so a working Telegram is not joined by an email every few minutes; and a mail plan has a daily quota).
  (a) the "way in" kinds (code unconfirmed or
  failed, "Code not working?", check-in missing on the arrival day; decision 84; plus the three
  "no code can be made" kinds, decision 105; plus `link_missing` and `no_access_point`) repeat until the
  owner taps "acknowledge" in admin or the cause is resolved; the open alert stores
  `acknowledged_at`; (b) a held code, or a revoke-unverified code, whose window overlaps another
  stay repeats until resolved; acknowledging does not stop it. A held code that overlaps nothing is
  urgent but does not repeat; a revoke-unverified code that overlaps nothing is a normal alert.
  The settings accept `alerts.repeat_minutes` only from 10 to 15 (decision 84). A channel that fails with `network`,
  `unauthorized` or `rate_limited` (a spent mail quota) is not tried again in the same run.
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
  time on the arrival day when that is earlier, while guests are not in a submitted batch (7-day look-back). The month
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
- **Job health:** if the scheduler breaks, the alerts it runs break too. Each successful
  5-minute run pings an external monitor (for example a free Healthchecks.io check), which
  notifies the owner after 20 minutes without a ping (`jobs.monitor_grace_minutes`). The admin header shows the last reconcile and
  the last pull.

### 7.6 Purge (daily) and erasure

Clears guest identities (including the date of issue), lead names, PINs, `registration.row_hash`,
old links, problem-report texts and owner notes (`purged_at` set; the row stays) after check-out +
`retention.problem_days`, problem photos (later) and old events by [data-model.md, Retention](data-model.md#retention).
ID data is kept 2 years from check-out (`retention.id_days` = 730, provisional; decision 88). Until
the owner confirms it, admin shows the setting as provisional; the accountant (O7) or ЕСТИ's answer
(O5) can still change it.

- **Cancelled and no-show stays** (decision 102): if nothing was submitted to ЕСТИ (no registration row with status `exported`, `submitted` or
  `done_in_portal`), their ID data
  is deleted after `retention.cancelled_grace_days` (*proposal:* 7); otherwise it is kept 2 years
  from the booked check-out date.
- **Guests entered but never completed** (decision 92) are purged on the normal schedule.
- **Erase guest data now** (decision 101): an action in the stay detail (`erase-guest-data` flow,
  logged in the audit log). During retention it keeps only the fields the ЕСТИ register duty
  requires and erases the rest (problem-report texts and owner notes, photos later, house-rules records). The owner
  has a short written procedure for erasure requests.
- The controller is „Ел енд Ди“ ООД, which holds the Railway, Beds24, Resend and Telegram
  accounts (decision 90). Data sits in Railway's EU region (Postgres, bucket); whether database
  backups stay in the EU is an open question for Railway support.

### 7.7 Guidebook (no media yet)

- **Editing** (owner only, `/admin/guides`): a guide has an English title (required; its address, the slug, is made
  from it and changes with it), an optional Bulgarian title, a category, an apartment or "shared", when guests see it
  (`before_check_in` or `after_check_in`) and an order. Blocks are text, steps, checklist, info card (with a copy
  button) and link button, each in English and Bulgarian; at most 50 per guide. Every block is checked against its
  Zod schema in `modules/guides/model/blocks.ts` on the server; a stored block that no longer passes (or a video) is
  left out of the guest page and the preview. A link may only be `https:`, `tel:` or `geo:`; anything else
  (`javascript:`, `data:`, `http:`) is refused. A step's photo id stays empty until media ships. Publishing needs at
  least one readable block. Writes are audited (`guide_created`, `guide_changed` with field names only,
  `guide_published`, `guide_unpublished`, `guide_deleted`). Deleting a guide clears any access point's link to it.
- **Who sees what** (`flows/guest-guides.ts`, `modules/guides/model/visibility.ts`): published guides only; a shared
  guide for every stay and an apartment's guide for its stays; `before_check_in` from the first visit,
  `after_check_in` once check-in is completed or access released. A held, cancelled or no-show stay sees none. A
  guide not open yet answers 404 with a plain "not available" page.
- **Guest pages:** the home page lists the open guides by category in the guest's language (English when the
  Bulgarian text is empty, marked `lang="en"`); the access page links the guide an access point names. A guide page
  saves itself for offline like home and access (`sw.js` already keeps every `/s/` page network-first). A link
  button opens in a new tab with `rel="noopener noreferrer"`; the copy button uses the clipboard API and says
  "Copied".

## 8. Environments, secrets, CI

| Environment | App | Database and files | Integrations |
|---|---|---|---|
| Local | `pnpm dev` (Vite dev server, port 3000) | A local Postgres (`DATABASE_URL` in `.env.local`, see `.env.example`); no bucket yet | An integration without its variables is left out (null); tests use fakes. Real SwitchBot only with an explicit flag, prefix `aptm-d-`, no orphan cleanup |
| Production | Railway project `apt-manager`, environment `production`, service `web` | Railway Postgres 18 in `europe-west4`; the bucket is planned (P0.4 check 4) | Real |

There is a Railway environment `staging` as well, for rehearsals: password-only owner login (`OWNER_SECOND_FACTOR=off`),
door-code prefix `aptm-s-` and no Beds24 token.

**Environment safety.** Railway injects `RAILWAY_ENVIRONMENT_NAME` (`production` or `staging`) into every running
service; nobody sets it, and a copied or reset variable block cannot drop it. It is absent locally, in CI and in the
e2e build (which runs with `NODE_ENV=production`, so `NODE_ENV` is never used for these rules). `src/platform/env.ts`
refuses to start when:

- `OWNER_SECOND_FACTOR=off` is set in the `production` environment, or anywhere with the production prefix `aptm-p-`;
- `ACCESS_CODE_PREFIX` is set on Railway and is `aptm-p-` in any environment but `production`, or is not `aptm-p-`
  in `production` (a staging service with the production prefix would delete production's door codes as orphans; a
  production one without it never cleans up);
- `BEDS24_REFRESH_TOKEN` is set without `GUEST_ORIGIN` (bookings imported meanwhile would never get a link);
- `OWNER_SECOND_FACTOR=off` starts the app: it still boots, with a `warn` log line `owner_second_factor_off`.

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
  channel, `HEALTHCHECK_PING_URL`) in one danger notice.
- **Orphan-code cleanup** (the daily delete of expired and orphan codes) runs only when `isProduction` and the prefix
  is `aptm-p-`. The start-up line `integrations_configured` names the environment (`local` when Railway sets none)
  and whether Beds24 writes are on.

**Deploy.** Railway builds the repository with Railpack (Node 22, pnpm from `packageManager`). The pre-deploy
command `pnpm db:migrate` applies new migrations first; if it fails, the deploy stops. Then `pnpm start` runs
`.output/server/index.mjs`, and Railway waits for `/healthz` (60 s timeout) before it switches over. During a
deploy the old and the new container run side by side for a short time; the job leases (section 7) cover that.
Service settings are set in Railway, because `railway.json` is no longer read; moving them into Railway's code
config is left for later. So far the app is deployed by hand with the Railway CLI. `.railwayignore` keeps
`spikes/`, `docs/` and `.secrets/` out of the upload.

**Secrets and variables.** Railway variables in production; `.env.local` (gitignored) locally; originals of
secrets in the gitignored `.secrets/`. Never in the repository or the docs. `src/platform/env.ts` checks the
required ones the first time they are read (not at build time) and names the missing ones without printing values.

| Variable | Purpose | Status |
|---|---|---|
| `DATABASE_URL` | Postgres; a reference to the Railway Postgres service in production | Set |
| `BEDS24_WEBHOOK_SECRET` | Secret header on `/webhooks/beds24` (at least 32 characters) | Set |
| `BETTER_AUTH_SECRET` | Signs session cookies, encrypts TOTP secrets and recovery codes. `BETTER_AUTH_SECRETS` (plural) is refused at start: Better Auth would use it instead | Set |
| `BETTER_AUTH_URL` | The public origin the owner signs in on; also what the CSRF check compares with | Set (Railway domain for now) |
| `GUEST_ORIGIN` | The guest link host (decision 79); also trusted by the CSRF check. Guest links cannot be issued without it | **Required** when `BEDS24_REFRESH_TOKEN` is set; set in production |
| `RAILWAY_ENVIRONMENT_NAME` | `production` or `staging`, set by Railway itself, never by hand. Keys the environment-safety rules above; unset locally, in CI and in the e2e build | System-set |
| `DATA_KEY_V1` | Key for field encryption of ID data and door codes, 64 hex characters (`openssl rand -hex 32`); the ЕСТИ row-hash key is derived from it | **Required** by `src/platform/env.ts` since phase 1.1 (decision 103): the app does not start without it. **Must be set on Railway before the next deploy** |
| `OWNER_SECOND_FACTOR` | `off` lets the owner's password alone open the admin, for testing; unset or `on` asks for the authenticator app or a recovery code. Only these two values are accepted. Refused in `production` and with the prefix `aptm-p-` | Unset (on) in production; `off` on staging only |
| `ACCESS_CODE_PREFIX` | Prefix of the door-code names this environment owns: `aptm-p-` production, `aptm-s-` staging, `aptm-d-` local. Required with `SWITCHBOT_TOKEN`. On Railway it must be `aptm-p-` exactly in `production` | Set on both |
| `BEDS24_REFRESH_TOKEN`, `SWITCHBOT_TOKEN`, `SWITCHBOT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`, `HEALTHCHECK_PING_URL`, bucket credentials | Integrations; an unset one is left out (null), never replaced by a fake. Missing in production, Beds24 and SwitchBot fail their steps | Planned, added with each integration |

- `DATA_KEY_V1` is also kept in the owner's password manager. Railway variables can be read in the dashboard, but a
  lost or rotated key makes every stored ID unreadable, including data needed for ЕСТИ corrections, so the copy
  outside Railway is the one that counts (O20). `pnpm owner:create` writes the owner's login material (password,
  authenticator key, recovery codes) to a file under `.secrets/` once; move it to the password manager too and
  delete the file.
- **CI (P0.4 check 11):** `.github/workflows/ci.yml` runs once per commit, on pushes to `master` and on pull
  requests (not on every branch push, so the same commit is not tested two or three times: the account's free
  private-repo minutes are shared, about 12 job-minutes per run). Commits that only change `docs/` skip it. No
  secrets and no deploy. Job `checks`: frozen install, `typecheck`, `lint`, `lint:deps`, `prettier --check .`,
  `pnpm test`, `pnpm build`. Job `db`: a Postgres 18 service (the version Railway runs), then `pnpm test:db`. Job
  `e2e`: the same service, Chromium and WebKit from Playwright, then `pnpm test:e2e` (it builds first). The suites
  create their own throwaway databases and random keys and use fakes; no integration variable is set. Railway's
  `web` service has "Wait for CI" on in production and staging: it deploys a commit only after its run is green, a
  red run blocks the deploy, and a commit with no run (docs only) is skipped. Branch pushes without a pull request
  get no CI run, so run the same commands locally before pushing.
- Production: a deploy applies migrations, then replaces the container. Rollback: redeploy the previous Railway
  deployment. Migrations only move forward, so a rollback after a destructive migration needs a database restore;
  keep migrations additive where possible.
- **Backups (planned, P0.4 check 14):** a scheduled Railway Postgres backup, restored once into a scratch database
  to prove it works; one more restore drill after real data exists (phase 1). Retention and price are not
  confirmed. Open question for Railway support: do backups of an EU-region database stay in the EU? Optional
  proposal: a scheduled dump to the bucket for longer history. No longer-term export in v1 otherwise.
- **Monitoring (planned, P0.4 checks 8 and 13):** the 5-minute job pings an external monitor; Telegram and Resend carry
  alerts (section 7.5). Cost and resource use of the service and Postgres are recorded in P0.4 check 12.

## 9. Security

**Guest link.** 32 random bytes, base64url, in the path `/s/<token>`. Only its SHA-256 hash is
stored. Expires at the later of 23:59 Sofia time on the check-out day plus `links.grace_days` and the stay's check-out time (`linkExpiresAt`, decision 106); revoked on
cancellation (held while the stay's code is protected); rotated on **replace** (resend does not
change it). Failed lookups are rate-limited per client address, in memory per process (decision 121; `platform/rate-limit.ts`, used by `server/guest/open-link.ts`). Guest pages send `Referrer-Policy: same-origin` (the token never leaves the site, while the page's own calls carry the `Referer` the CSRF check needs) and `noindex`, and never return ID
data.

**Field encryption.** AES-256-GCM with `node:crypto` (synchronous, so repos map rows without awaits; decision 103),
random 96-bit IV per value. The additional data is the JSON array `[keyId, table, column, rowId]`, so a value cannot be
moved to another row or column. Stored as `v1.<iv>.<ciphertext>` (base64url), where the ciphertext ends with the
GCM tag; the version prefix picks the key, which allows rotation. Key: the Railway variable
`DATA_KEY_V1`, required at startup. Other keys are derived from it with HKDF-SHA256 and a fixed purpose
string, so no second variable is needed: the ЕСТИ `row_hash` HMAC uses `registration.row_hash`. Token hashes are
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
  later). The app's secret and the recovery codes stay stored, so removing the variable switches it back on with
  nothing to set up again. Meant for staging; production keeps it unset. Sign-in tries are rate-limited per client address (`X-Real-IP` from
  Railway's edge).
- `/api/auth/*` serves only the endpoints the owner screens use (`src/platform/auth/http-allowlist.ts`);
  the rest, such as sign-up, change password or new recovery codes, answer 404. "Trust this device" is
  refused, and a passkey must check the person (Face ID, fingerprint or PIN), because it replaces both
  the password and the code.
- **Every admin server function** checks the owner's session and second factor in `adminAuth`
  (401 or 403, never data). Needed because server functions live under `/_serverFn/*`, not `/admin`,
  so a check on the route alone would not cover them. The admin layout redirects to sign-in, but that
  only steers the pages.
- Recovery codes are kept in the owner's password manager (decision 84), next to `DATA_KEY_V1`.

**Other.** `createCsrfMiddleware()` in `src/start.ts` checks every server function call and every
request with an unsafe method, except `/webhooks/*` (each webhook checks its own secret header). It
compares the Origin with the public origins (`BETTER_AUTH_URL`, `GUEST_ORIGIN`), because behind Railway's edge the app sees `http://`.
In order: `Sec-Fetch-Site` must be `same-origin`; without it (Safari before 16.4) the `Origin`, else the
`Referer`'s origin, must be `BETTER_AUTH_URL` or `GUEST_ORIGIN` (decision 79); a call with none of the three is
refused, GET included, because some GET server functions write (link opens, shown codes); see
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
uses zod needs no care: `src/platform/zod-jitless.ts` sets `z.config({ jitless: true })` and is the first import of `src/start.ts` and `src/router.tsx`, the two files Start's client entry evaluates first, so it runs before any schema is built (`test/e2e/zod-csp.e2e.test.ts` fails if a page's zod probes `new Function`). A test asserts `connect-src 'self'` (`test/e2e/csp.e2e.test.ts`). Webhook secret compared in constant time; payloads never stored. Audit log
for viewing, entering or editing guest data, ЕСТИ exports and discarded batches, released access, "code not working"
presses, revoked codes, revoked links, new door codes, shown lockbox codes, changed access points, time overrides, no-show and left-early marks,
erased guest data, replaced links, acknowledged alerts and settings changes (decision 114). Logs and alerts never hold ID data,
PINs, tokens or MRZ text. Required secrets checked at startup. Dependencies pinned.

## 10. Testing strategy

Pragmatic TDD: tests first for the risky logic. Coverage target 80% for `modules`, `flows`,
`integrations` and `shared`; UI is covered by E2E and screenshots.

| Level | What | Tool |
|---|---|---|
| Unit (tests first) | Door-code timing (incl. the start-time clamp and late-booking alert), wanted/diff, grant transitions (incl. capped deletes, revoke unverified, held grants beside their replacement, PIN reuse); `apply-booking` incl. room 761531, room moves, `new`, `noShow`, and a failed apply that a later webhook or pull with the same `modifiedTime` applies; protected link hold; ЕСТИ rows, CSV escaping, NEW/UPD/DEL, corrections due; check-in validation per citizenship; MRZ mapping, century, countries, ЕГН; tokens and encryption; alerts carry no personal data | Vitest |
| Integration | `repo.ts` files and flows against a real local Postgres with fake adapters: `*.db.test.ts`, one throwaway database per run, real migrations applied (`test/support/test-database.ts`; server from `TEST_DATABASE_ADMIN_URL`, default the local one). Files run one at a time | Vitest, `pnpm test:db` (`vitest.db.config.ts`) |
| Contract | Adapters against recorded real replies: Beds24 webhook and GET, SwitchBot keyList and errors | Vitest + `test/fixtures` |
| MRZ | Parser and mapping on specimen lines; OCR on specimen images; real phone photos by hand, never committed | Vitest, manual |
| E2E (built) | The production build (`.output`) started against a throwaway database with the owner account in it, tested over HTTP and in Chromium and WebKit: admin login with passkey and TOTP, CSRF, security headers, the service worker and offline pages, and a clean shutdown on SIGTERM (`test/e2e/`, `test/support/server-global-setup.ts`) | Vitest + Playwright, `pnpm test:e2e` (builds first; `vitest.e2e.config.ts`) |
| E2E (to build) | Open link → check-in → code shown → guide → report problem; check-in CSP header; 320/768/1024/1440 px screenshots; axe; keyboard; reduced motion | Playwright |
| Import rules | Layers, module doors, cycles, scanner libraries (section 6) | `pnpm lint:deps` |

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
| 11 | Domain for the guest and admin links and for Resend (O15); one host name or two; whether Railway database backups stay in the EU | Deploy, passkeys |
| 12 | Building entrance access method; one lockbox per building or per apartment | Access points |
| 13 | Check-in and check-out times | Code windows |
| 14 | ЕСТИ questions (children, BG/EU fields, place ids, how UPD and DEL are matched, room moves, price) | [data-model.md](data-model.md#open-questions) |
| 15 | Do API info-item writes fire a Beds24 webhook? What does an Auto Action do when switched on for bookings that already meet its conditions? | Loop safety, cut-over |
