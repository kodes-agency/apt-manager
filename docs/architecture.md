# Architecture

Status: agreed direction for v1, 2026-11-22, revised after the doc review the same day. Scope: the
owner's two apartments A10 and A11 (Elegance Expo, Sofia). Tables, states and settings defaults:
[data-model.md](data-model.md). Research: [research/](research/). The earlier SaaS plan is
archived in [archive/saas-plan-2026-11-21/](archive/saas-plan-2026-11-21/).

> **Hosting changed on 2026-12-07 ([decision 78](decisions.md#hosting-change-2026-12-07)).** The app moves
> to Railway (Node service, Postgres, bucket, cron, EU region), with Better Auth for the admin. On 2026-12-07
> the admin login and security ([section 9](#9-security)), the check-in and scan flow ([7.2](#72-check-in-with-on-device-document-scan)),
> the door-code flows ([7.3](#73-door-codes-and-the-reconciler)), alerts ([7.5](#75-problem-reports-and-alerts)) and
> purge ([7.6](#76-purge-daily-and-erasure)) were brought up to date with decisions 77–102. Sections 7.1 and 7.4
> are partly updated (one transaction instead of `db.batch()`, settings keys, guests missing). The rest (stack, system overview,
> folder layout details, seams, runtime, bindings, environments and deployment) still describes Cloudflare Workers, D1,
> R2, the Images binding and cron triggers, and is rewritten in P0.4.

**Assumption** marks a choice not yet confirmed by the owner or a test. Uncertain outside facts
are in [Open questions](#11-open-questions).

## 1. Principles

1. **One app, one Worker**: guest pages, admin, webhooks and scheduled jobs.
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
| Hosting | Cloudflare Workers, **Paid plan** ($5/month) | Free plan's 10 ms CPU and 50 subrequests per run are too tight for SSR plus the 5-minute job |
| Database | D1, created with `--jurisdiction=eu` | Jurisdiction can only be set at creation |
| Files | R2, bucket created with `--jurisdiction eu`; Images binding for photo thumbnails | Uploads go through the Worker (under 100 MB), no presigned URLs. Videos are served with byte ranges |
| Database access | Drizzle, `drizzle(env.DB)`; multi-row writes with `db.batch()` | `db.transaction()` fails on D1. Pin Drizzle; pick 0.x or the v1 RC on purpose |
| Migrations | `drizzle-kit generate`, then `wrangler d1 migrations apply --remote` | `migrations_dir = "drizzle"` |
| Scheduled work | croner in the web service (UTC), each run behind a Postgres lease (P0.4 check 3) | `src/flows/scheduled/schedules.ts` lists each cron and its flows |
| Admin login | Better Auth in the app: one owner account, passkey first, authenticator app (TOTP) backup, sign-up closed (decision 78) | [Section 9](#9-security) |
| Alerts | Telegram Bot API (urgent) and Resend email; an external monitor for the jobs | |
| Validation | Zod at every boundary | Forms, server functions, webhooks, vendor replies, settings |
| Document scan | Live guided in-page scanner reading only the MRZ code lines (tesseract.js + Doubango `mrz.traineddata` + `mrz` parser; spike in `spikes/mrz-scan`, decision 77) | On the phone, lazy-loaded |
| Offline | Hand-written service worker (`public/sw.js`, P0.4 check 10), IndexedDB outbox | `vite-plugin-pwa` does not build with TanStack Start today. Saves allowlisted guest pages only (network first; the saved copy with no connection, a 5xx or no answer within 4 s) and built files (cache first); byte-range requests untouched. Guest pages call `saveForOffline()` so the first visit is kept too. Admin pages, auth answers and server function results carry `Cache-Control: no-store` |
| Tests | Vitest, Playwright, axe | CI on every push |

## 3. System overview

```text
  Guest's phone                     Owner's phone / laptop            Beds24 (hub)
  stay.<domain>/s/<token>           admin.<domain>
       │                                 │                                  │  ▲
       │                        Cloudflare Access              webhook      │  │ GET bookings
       │                        (login + MFA)                  (V2 POST)    │  │ POST GUESTLINK
       │                                 │                                  ▼  │
  ┌────▼─────────────────────────────────▼──────────────────────────────────▼──┴─────────┐
  │ ONE Cloudflare Worker (TanStack Start app, src/server.ts)                            │
  │  fetch():  guest routes /s/$token/*   admin routes /admin/*   /webhooks/beds24       │
  │            server functions /_serverFn/* (guest-token or admin-JWT middleware)       │
  │  scheduled(): */5 codes, alerts, link write-back · */15 Beds24 pull · daily jobs     │
  │                                                                                      │
  │  routes ─► flows ─► modules (stays, check-in, access, registration, guides, ...)     │
  │                        ▲ ports                                                       │
  │  integrations: beds24 · switchbot · esti-csv · telegram · resend · r2                │
  └──────┬─────────────────────┬─────────────────────┬─────────────────────┬─────────────┘
         │                     │                     │                     │
     D1 (EU)               R2 (EU) + Images      SwitchBot API         Telegram, Resend,
     stays, guests (enc),  guide media,          keypads A10, A11      job monitor ping
     codes (enc), ЕСТИ     problem photos        (through the Hub)

  Beds24 Auto Action sends the GUESTLINK text in the Airbnb / Booking.com / Vrbo chat.
  The owner downloads the ЕСТИ CSV from admin and uploads it in the ЕСТИ portal.
```

Two hostnames point at the same Worker. The guest hostname serves guest pages and the Beds24
webhook. The admin hostname sits behind Cloudflare Access. A host guard refuses admin routes on
the guest hostname and the reverse. The domain is not chosen yet.

## 4. Folder layout

One package, organised by business area. Route file names follow TanStack Router conventions;
check exact names when scaffolding.

```text
apt-manager/
├── src/
│   ├── server.ts                 Worker entry: fetch = TanStack handler, scheduled = flows/scheduled
│   ├── start.ts                  Global middleware: createCsrfMiddleware(), security headers, CSP
│   ├── router.tsx                Router setup
│   ├── container.ts              Composition root: builds real or fake adapters from env
│   ├── routes/                   File routes. Thin: validate, call a flow or module, render
│   │   ├── __root.tsx            HTML shell, fonts, theme
│   │   ├── index.tsx             Public landing: "open the link from your booking chat"
│   │   ├── licences.tsx          Open-source notices (tesseract.js Apache-2.0, Doubango BSD-3)
│   │   ├── s.$token/             Guest app, one stay per link
│   │   │   ├── route.tsx         Resolves the token; layout, language switch, navigation
│   │   │   ├── index.tsx         Home: the next step for this stage of the stay
│   │   │   ├── check-in.tsx      Guests (lead guest first, others added later), document scan, house rules, privacy notice
│   │   │   ├── access.tsx        Door code, "code not working?" with night contact number, lockbox fallback, entrance instructions
│   │   │   ├── guides.index.tsx  Guides visible at this stage
│   │   │   ├── guides.$slug.tsx  One guide
│   │   │   ├── report.tsx        Report a problem
│   │   │   └── m.$mediaId.ts     Server route: media for this stay (checks visibility, byte ranges)
│   │   ├── admin/                Owner app (admin hostname only)
│   │   │   ├── route.tsx         Layout; requires a Better Auth session; job health in the header
│   │   │   ├── index.tsx         Upcoming stays with status chips and "needs attention"
│   │   │   ├── stays.$stayId.tsx Stay detail: guests (enter, edit), link (resend, replace), codes,
│   │   │   │                     release access, revoke now, new door code, erase guest data now, did not arrive,
│   │   │   │                     left early, time override
│   │   │   ├── guides.index.tsx  Guide library
│   │   │   ├── guides.$guideId.tsx  Block editor with preview
│   │   │   ├── esti.tsx          Pending rows, export, mark submitted, corrections due
│   │   │   ├── problems.tsx      Problem reports
│   │   │   ├── alerts.tsx        Open alerts
│   │   │   ├── settings.tsx      Lockbox code, access points and instructions, house rules, ЕСТИ ids
│   │   │   │                     and prices, connections, retention, times, cut-over date
│   │   │   └── media.$mediaId.ts Server route: any media, owner only
│   │   └── webhooks/
│   │       └── beds24.ts         Server route: Beds24 booking webhook
│   ├── flows/                    Use cases spanning modules, one file each (section 7): apply-booking,
│   │                             pull-bookings, write-back-links, submit-check-in, release-access,
│   │                             reconcile-access, send-code-message, new-door-code, export-esti, report-problem,
│   │                             run-alert-checks, purge-expired, erase-guest-data, daily-checks; scheduled/ lists each cron with its flows and starts them
│   ├── modules/                  Business areas; each exposes index.ts only
│   │   ├── stays/                Stays from Beds24 bookings, room mapping, stay phase; BookingSource port
│   │   ├── guest-links/          Token create, replace, resolve, expire, hold
│   │   ├── check-in/             Form schema, required fields per citizenship group, house-rules
│   │   │                         acceptance, privacy confirmation, guest edits
│   │   ├── mrz/                  Browser only: live scan, OCR of the code lines, parse, map to suggestions,
│   │   │                         date of issue from the expiry (Bulgarian documents)
│   │   ├── registration/         ЕСТИ rows (NEW/UPD/DEL), batches, corrections due; RegistrationChannel port
│   │   ├── access/               Access points, grants, PINs, timing, reconciler; AccessProvider port
│   │   ├── guides/               Guides, blocks, visibility, block renderers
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
│   │   ├── esti-csv/             RegistrationChannel: ЕСТИ CSV writer
│   │   ├── telegram/             Notifier for urgent alerts
│   │   ├── resend/               Notifier for email
│   │   ├── r2/                   MediaStore on R2, photo thumbnails through the Images binding
│   │   └── fakes/                In-memory version of every seam for tests and local dev
│   ├── platform/                 Cloudflare plumbing, no business rules
│   │   ├── env.ts                Typed bindings and secrets; startup check for required ones
│   │   ├── db/                   Drizzle client, schema barrel, batch and chunk helpers
│   │   ├── crypto/               Field encryption (AES-256-GCM), token hashing, constant-time compare
│   │   ├── auth/                 Better Auth instance, adminAuth middleware (owner session + second factor), owner set-up
│   │   ├── middleware/           guestStay (token), rateLimit, hostGuard
│   │   ├── http.ts               fetch with timeout, retry, redacted logging
│   │   ├── log.ts                Structured logger with redaction (no console.log in app code)
│   │   └── jobs/                 Scheduler (croner), runJob and the Postgres job lease, so overlapping runs skip
│   ├── shared/                   Pure helpers: Result, ids, Sofia time, country tables, ЕГН check
│   ├── ui/                       Design system: tokens, type, components ("printed welcome book")
│   ├── i18n/                     English and Bulgarian messages
│   └── pwa/                      saveForOffline (registers the worker, saves the page), manifest, IndexedDB outbox
├── public/
│   ├── sw.js                     The service worker, plain JavaScript served as-is
│   ├── ocr/                      Self-hosted tesseract worker, core, mrz.traineddata
│   └── icons/
├── drizzle/                      Generated SQL migrations (committed)
├── e2e/                          Playwright: guest path, admin smoke, screenshots, axe, CSP check
├── test/fixtures/                Recorded Beds24 and SwitchBot replies, MRZ specimen images
├── scripts/                      build-sw, beds24-setup (invite code → refresh token), seed
├── .github/workflows/ci.yml
├── .dependency-cruiser.cjs       Import rules from section 6
├── wrangler.jsonc                Worker, D1, R2, Images, crons
├── vite.config.ts
├── drizzle.config.ts
└── package.json
```

Real document photos used to test the scanner never enter the repository; only public specimen
images do.

**Inside one module** (example: `modules/access/`):

| Path | Holds |
|---|---|
| `index.ts` | The only file other code may import |
| `model/` | Types and pure rules: `grant-state.ts`, `timing.ts`, `pin.ts`, `desired.ts`, `diff.ts`. No I/O; the time is passed in |
| `provider.ts` | The `AccessProvider` interface (the external seam) |
| `repo.ts` | D1 queries for this area (Drizzle). Concrete, not an interface; tested against local D1 |
| `schema.ts` | Drizzle tables owned by this area |
| `server.ts` | Server functions, each with guest or admin middleware |
| `components/` | React components, e.g. `DoorCodeCard` (guest), `GrantTable` (admin) |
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
  bookingId: number; masterId: number | null; roomId: number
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

// modules/media/store.ts — R2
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

Layers: `server.ts`, `routes/` → `flows/` → `modules/*/index.ts` → `platform/`, `shared/`.
`integrations/` implement module ports and are wired in `container.ts`.

Two rules, enforced by dependency-cruiser in CI:
1. Code outside a module imports it only through its `index.ts`.
2. No import cycles.

Conventions (checked in review, not by tooling):
- Vendor code lives only in `integrations/`. Integrations import only the port types of the module
  they implement, plus `platform/http`, `platform/log` and `shared`.
- No module imports `flows/` or `integrations/`. Effects across modules (a cancellation revoking a
  code) happen in `flows/`.
- `mrz` and `tesseract.js` load only through a dynamic `import()` from the scan button. Server code
  never imports them.

## 7. Main flows

Scheduled jobs run in the always-on web service: croner, started by a Nitro plugin, with every cron listed in
`src/flows/scheduled/schedules.ts`. Its timers do not keep the process alive, so a container stopped by a
deploy (SIGTERM) still exits once in-flight work is done (Nitro's own task runner did not). Every run goes through `runJob`
(`src/platform/jobs/`): it takes the job's lease in `job_lease` first and is skipped while another run holds it,
also across containers (Railway runs the old and the new one side by side during a deploy). Runs log `job_done`,
`job_skipped` or `job_failed`. Each job writes `last_success` to `integration_state` when it finishes cleanly
(phase 1).

| Cron (UTC) | Flows |
|---|---|
| `*/5 * * * *` | reconcile-access, write-back-links, run-alert-checks; then ping the external monitor if all succeeded |
| `*/15 * * * *` | pull-bookings (**assumption** until credit costs are measured) |
| `30 1 * * *` | purge-expired, expire links, daily-checks: battery, cleanup of expired and orphan app codes (03:30–04:30 Sofia time) |

### 7.1 Beds24 sync and link write-back

1. **Webhook.** Beds24 POSTs the V2 booking (`twoWithPersonalData`) to `/webhooks/beds24` on the
   guest host with a long random secret in a custom header (wrong secret: 401). Zod parses it,
   allowing unknown fields (the schema is marked Alpha). A repeat `(booking id, modifiedTime)` in
   `beds24_event` gets 200 and stops. Otherwise `apply-booking` writes the stay changes **and** the
   `beds24_event` row in one transaction, and the route answers 200. If the apply fails, nothing is
   recorded and the route answers 500, so Beds24 retries and the next pull can still apply the
   change. Beds24 and SwitchBot calls run after the response (`waitUntil`, to check) or on the next
   5-minute run.
2. **Pull** (safety net): `GET /bookings` for property 369898 with `modifiedFrom` = cursor minus
   an overlap, `departureFrom` = yesterday, every status listed (confirmed, new, request,
   inquiry, cancelled) and `includeInfoItems=true`. Same `apply-booking`. The cursor moves only
   past bookings that were applied. It also keeps the refresh token alive (it dies after 30 days
   unused). The access token is cached until `expiresIn`.

`apply-booking` rules (pure core, tested first):

| Case | Result |
|---|---|
| `modifiedTime` not newer than stored | Ignore (stale or duplicate) |
| Status `black` | Ignore (owner blocks, not stays) |
| `roomId` 761494 / 761495 | Apartment A10 / A11 (from the `apartment` table) |
| `roomId` 761531 (virtual Booking.com room) | Stay **unassigned**: no door code, no apartment notes, no ЕСТИ export; **urgent** owner alert at once (a booking left there does not fit one apartment for the whole stay) |
| Other room or property | Ignore and alert |
| `confirmed` or `new` | Stay confirmed; create a guest link if none is active. `new` counts as booked (**assumption**, decision 64) until P0.2 shows what it means |
| `inquiry`, `request` | Stay pending, no link |
| `cancelled` | Revoke the link and codes, unless the code is protected (7.3): then both are held for the owner; ЕСТИ rows void or DEL |
| Sub-status `noShow` | ЕСТИ rows void, or DEL if exported |
| Dates changed | New check-in/out times; codes replaced (7.3: same PIN where possible, protected rule applies); ЕСТИ UPD if exported; link expiry moves |
| Room changed (761531 → A10/A11, A10 ↔ A11) | Codes follow the real room: old room's code revoked or held, new room's code planned; ЕСТИ: DEL for the old place and NEW for the new one if exported, otherwise void + NEW (**assumption**) |
| Cancelled → confirmed | Stay confirmed; new link |

**Link write-back** (after apply, retried every 5 minutes): `writeGuestLink` adds the `GUESTLINK`
info item, or updates the existing one by id so there is never a second one. The returned id is
stored and the temporary encrypted URL is cleared. Three failures raise an alert (urgent if
arrival is within 72 h, `alerts.link_failure_urgent_hours`, **assumption**). The app writes `GUESTLINK` only for stays arriving on or
after `links.cutover_on`; while the setting is empty (shadow week) it creates links but writes
none. **Assumption**, checked in P0.2 step 9: an API write that changes only info items fires no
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

1. `guestStay` middleware hashes the token, loads the stay, rejects expired or revoked links and
   rate-limits failures.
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
| Date of issue (decision 83) | Required; optional under 18 | Same | OECD citizens required, others optional |

   This table lives in one file (`modules/check-in/model/required-fields.ts`), keyed by
   citizenship group, so ЕСТИ support's answer (O5) is a configuration change.

3. **Scan document** (optional per guest; a setting can switch it off). A live, guided in-page
   scanner (decision 77; spike in `spikes/mrz-scan`). It loads the `mrz` module and self-hosted OCR
   files (about 2.8 MB gzip once, then cached), opens the camera with `getUserMedia`, and reads
   only the code lines: the back of an ID card, or the passport photo page. Nothing printed is
   read. Frames are read until every check digit is valid. Mapping: birth century (from the ЕГН
   for Bulgarians), alpha-3 → alpha-2 country, P → passport, I/A/C → ID card, ЕГН only for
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
   submit validates with the same Zod schema and, in one Postgres transaction, marks the
   check-in complete for the lead guest, writes ЕСТИ NEW rows for the confirmed guests and an audit
   entry. Check-in counts as complete once the lead guest is confirmed and the house rules are
   accepted (decision 81). Until everyone booked is confirmed the stay shows "guests missing" and
   is in the 20:00 ЕСТИ reminder (7.4). Only confirmed guests count and get ЕСТИ rows. Then it nudges the reconciler for this stay.
6. Afterwards the guest sees names and counts, never document numbers or ЕГН. Corrections go
   through the owner, who edits in the stay detail; an edit after export creates UPD rows.
7. **Release access without check-in** (Airbnb requires an alternative on request): the owner
   sets the check-in to `released` (audited) and the door code can show. The admin shows the code,
   once confirmed, with a ready English or Bulgarian chat message. The stay shows "ЕСТИ data
   missing" until the owner enters the guests in the stay detail (`entry_method` = owner), which
   completes the check-in and creates NEW rows. The arrival-day ЕСТИ reminder (7.4) includes it.

### 7.3 Door codes and the reconciler

Settings keys and defaults: [data-model.md, Settings](data-model.md#settings-and-places).

| Rule | Value |
|---|---|
| A code is wanted when | Stay confirmed, apartment assigned, not checked out, and (now ≥ check-in time − `access.lead_hours`, or check-in completed, or access released) |
| Valid window | Check-in time → check-out time (`timeLimit` code). A create or resend after the start time uses the next full minute as the start (`timing.ts`); P0.1 step 13 checks whether SwitchBot needs this |
| Guest sees the code | Check-in completed (lead guest confirmed, house rules accepted; decisions 81, 89) or released, and code confirmed. "Confirmed" means listed in the keypad's key list: necessary, not proof that the keypad accepts it. No arrival-day gate, so the phone keeps it offline |
| Directions before check-in | Access points have `show_from` = `always`, `checkin` or `released`. Directions and entrance instructions use `always`, so the guest sees them from the first visit (decision 97). Any code on an access point shows only after check-in |
| Access page | Network-first: online, it always fetches the current code; offline, it shows the cached one. A "your code has changed" banner shows when the code differs from the one the phone last saw. A hint suggests saving the code. The code is also sent in the platform chat through Beds24 once check-in is complete and the code is confirmed (decision 94; mechanism tested in P0.2) |
| Not confirmed in time | Urgent alert at the later of arrival − `access.alert_hours` and first create + `access.late_alert_minutes`. This is separate from the late-booking delay for link and check-in alerts (7.5) |
| Fallback | Still not confirmed: the lockbox code shows from the arrival day (Sofia time) to guests who completed check-in or were released, plus urgent alert. A Booking.com stay still unplaced (no apartment) shows "we are confirming your apartment; the host will message you", with no code and no lockbox code (decision 82) |
| "Code not working?" | From the arrival day, inside the code window: shows the lockbox code and instructions, urgent alert, audit entry. The screen also shows the night contact number (`contact.emergency_phone`), saved on the phone with the access page so it shows offline; revealing the lockbox code still needs a connection (decision 80) |
| Protected code | Already shown, and now is between check-in − `access.protect_hours` and check-out. Never revoked automatically: held together with the guest link, urgent alert with a "Revoke now" button (revokes both). If its window overlaps another confirmed stay on that door, the alert repeats until resolved and is pinned at the top of "needs attention" |
| Code name | `<prefix><stay short id>-<n>`. The prefix comes from `ACCESS_CODE_PREFIX` per environment (production `aptm-p-`, local `aptm-d-`). Only names with this environment's prefix are touched; the owner's manual codes and phase 0 test codes (`spike-`) never are |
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
     (10 minutes and 5 attempts are **assumptions**).
   - `confirmed` → missing before its end → back to `creating`, logged.
   - `revoking` → absent from the list, or listed as expired after its end → `revoked`. Otherwise
     `deleteKey`, at most `access.delete_attempts` times with back-off (next run, then 1 h, then
     6 h; **assumption**). Still listed after that and before its end → `revoke_unverified` +
     owner alert to delete it in the SwitchBot app (urgent if its window overlaps another stay on
     that access point).
   - `revoke_unverified` → absent → `revoked`. No more API deletes.
5. Hub offline (error 171), keypad offline (error 161) or unauthorized → one deduplicated urgent
   alert; no more calls this run. SwitchBot also answers "Unauthorized" once the daily quota is
   used up, so the call counter (step 7) tells the two apart.
6. Save changes in one Postgres transaction.
7. Count SwitchBot calls per day in `integration_state`; alert at half of the 10,000-call limit.

Daily checks (01:30 UTC, 03:30–04:30 Sofia time): expired and orphan codes with this environment's prefix get one delete
attempt each (production only), so expired codes do not fill the keypad; an alert fires when the
codes listed on a keypad pass 80% of its limit (limit from P0.1 step 16). Lock and keypad battery
is read for doors with an arrival in the next 3 days; low battery raises a normal alert
(threshold **assumption**).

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
   ЕГН 10).
3. One transaction: batch row, rows marked exported, audit entry with counts only. The file goes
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
7. At `esti.reminder_time` (20:00 Sofia) on the arrival day, any stay whose guests are not in a
   submitted batch raises an alert: pending or exported rows, a stay that shows "guests missing"
   (decision 81), or a released stay with no guests entered. The law says "immediately".
8. Later, a RegiX channel implements the same interface in an `automatic` mode.

### 7.5 Problem reports and alerts

- Guests can report from the arrival day until the link expires (before that, the platform chat):
  category, text, optional photo. The photo is uploaded through the app to a private key in the
  Railway bucket; the server makes the thumbnail with `sharp` (decision 78). Offline reports wait in an
  IndexedDB outbox and replay on the `online` event or at app start; a client id stops duplicates.
- One open alert per dedupe key. Urgent kinds (decision 70): code unconfirmed or failed, "code not
  working?", revoke unverified overlapping another stay, hub or keypad offline, problem reports,
  held protected code, unassigned stay, check-in missing on the arrival day, link write-back
  failing within 72 h of arrival (`alerts.link_failure_urgent_hours`) → Telegram and email. Normal → email. Telegram failure falls back
  to email; if both fail, admin shows a banner. **Repeats**, both every
  `alerts.repeat_minutes` (10–15) on Telegram: (a) the three "way in" kinds (code unconfirmed or
  failed, "Code not working?", check-in missing on the arrival day; decision 84) repeat until the
  owner taps "acknowledge" in admin or the cause is resolved; the open alert stores
  `acknowledged_at`; (b) a held code, or a revoke-unverified code, whose window overlaps another
  stay repeats until resolved; acknowledging does not stop it.
- Time-based kinds (run-alert-checks): link not opened at arrival − `alerts.link_unopened_hours`;
  check-in not complete at arrival − `alerts.checkin_missing_hours` (email) and
  `alerts.checkin_missing_urgent_hours` before check-in time on the arrival day (urgent). For a stay whose link is written after the normal alert point has passed, the "link
  not opened" and "check-in not complete" alerts fire `alerts.late_booking_delay_minutes` (60,
  **assumption**) after the link is written, instead of at once. Each links to an admin page with a ready
  English and Bulgarian chat message and "release access".
- **No personal data in alerts:** the stay's short id, apartment, dates, category and an admin
  link only. A unit test checks every alert kind.
- **Job health:** if the scheduled handler breaks, the alerts it runs break too. Each successful
  5-minute run pings an external monitor (for example a free Healthchecks.io check), which
  notifies the owner after 20 minutes without a ping (`jobs.monitor_grace_minutes`). The admin header shows the last reconcile and
  the last pull.

### 7.6 Purge (daily) and erasure

Clears guest identities (including the date of issue), lead names, PINs, `registration.row_hash`,
old links, problem photos and old events by [data-model.md, Retention](data-model.md#retention).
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
  requires and erases the rest (problem-report text and photos, house-rules records). The owner
  has a short written procedure for erasure requests.
- The controller is „Ел енд Ди“ ООД, which holds the Railway, Beds24, Resend and Telegram
  accounts (decision 90). Data sits in Railway's EU region (Postgres, bucket); whether database
  backups stay in the EU is an open question for Railway support.

## 8. Environments, secrets, CI

| Environment | Worker | D1 / R2 | Integrations |
|---|---|---|---|
| Local | `vite dev` / `wrangler dev` | Local (Miniflare) | Fakes; real SwitchBot only with an explicit flag, prefix `aptm-d-`, no orphan cleanup |
| Production | `apt-manager` | EU database and bucket | Real |

There is no staging environment: it would run the same fakes as local (Beds24 has no sandbox).

- Secrets: `DATA_KEY_V1`, `BEDS24_REFRESH_TOKEN`, `BEDS24_WEBHOOK_SECRET`, `SWITCHBOT_TOKEN`,
  `SWITCHBOT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`,
  `HEALTHCHECK_PING_URL`. Vars: `ACCESS_TEAM_DOMAIN`, `ACCESS_POLICY_AUD`, `OWNER_EMAIL`,
  `ACCESS_CODE_PREFIX`, hostnames. Locally in `.dev.vars`; originals in the gitignored `.secrets/`.
- `DATA_KEY_V1` is also kept in the owner's password manager. Worker secrets cannot be read back,
  and losing the key makes every stored ID unreadable, including data needed for ЕСТИ corrections.
- CI on every push (GitHub Actions): frozen install, format, lint, import rules, typecheck, unit
  and integration tests with coverage, build, Playwright against the built Worker with fakes.
- Production: a manual workflow run applies migrations, then deploys. Rollback: redeploy the
  previous version; restore data with D1 Time Travel.
- Backups: D1 Time Travel (30 days on Paid). No longer-term export in v1.

## 9. Security

**Guest link.** 32 random bytes, base64url, in the path `/s/<token>`. Only its SHA-256 hash is
stored. Expires at 23:59 Sofia time on the check-out day plus `links.grace_days`; revoked on
cancellation (held while the stay's code is protected); rotated on **replace** (resend does not
change it). Failed lookups are rate-limited per IP (mechanism chosen in P0.4,
**assumption**). Guest pages send `Referrer-Policy: no-referrer` and `noindex`, and never return ID
data.

**Field encryption.** AES-256-GCM (WebCrypto), random 96-bit IV per value, table + column + row
id as additional data so a value cannot be moved to another row. Stored as
`v1.<iv>.<ciphertext>`; the version prefix allows key rotation. Key: the Railway variable
`DATA_KEY_V1`. List of encrypted fields:
[data-model.md](data-model.md#what-is-encrypted).

**Admin login** (decision 78). Better Auth inside the app:
- One owner account, **sign-up closed**; the database refuses a second account too. Passkey first; the
  password then a code from an authenticator app (TOTP), or a recovery code, as backup.
- The owner account is created by `pnpm owner:create` with the authenticator app already on, so the
  password never opens a session by itself, and turning the app off is disabled. Adding a passkey needs a
  sign-in from the last 10 minutes. Sign-in tries are rate-limited per client address (`X-Real-IP` from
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
compares the Origin with `BETTER_AUTH_URL`, because behind Railway's edge the app sees `http://`.
Every response, errors included, carries a base set of headers (`src/platform/security-headers.ts`):
HSTS, `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy` and
`Permissions-Policy: camera=()`. A header a route sets itself is kept, so the check-in page must set
its own `Permissions-Policy: camera=(self)`; check that Nitro's route rules do not overwrite it. The full CSP comes in
phase 1; the check-in page uses the CSP from the spike (`spikes/mrz-scan/scripts/serve.mjs`):
`script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'` (tesseract `workerBlobURL: false`, no
`blob:`), `connect-src 'self'`, `img-src 'self' blob: data:`, and `Permissions-Policy:
camera=(self)`. A Playwright test asserts `connect-src 'self'`. Webhook secret compared in constant time; payloads never stored. Audit log
for viewing, entering or editing guest data, ЕСТИ exports, released access, "code not working"
presses, revoked codes, new door codes, erased guest data, replaced links and settings changes. Logs and alerts never hold ID data,
PINs, tokens or MRZ text. Required secrets checked at startup. Dependencies pinned.

## 10. Testing strategy

Pragmatic TDD: tests first for the risky logic. Coverage target 80% for `modules`, `flows`,
`integrations` and `shared`; UI is covered by E2E and screenshots.

| Level | What | Tool |
|---|---|---|
| Unit (tests first) | Door-code timing (incl. the start-time clamp and late-booking alert), wanted/diff, grant transitions (incl. capped deletes, revoke unverified, held grants beside their replacement, PIN reuse); `apply-booking` incl. room 761531, room moves, `new`, `noShow`, and a failed apply that a later webhook or pull with the same `modifiedTime` applies; protected link hold; ЕСТИ rows, CSV escaping, NEW/UPD/DEL, corrections due; check-in validation per citizenship; MRZ mapping, century, countries, ЕГН; tokens and encryption; alerts carry no personal data | Vitest |
| Integration | `repo.ts` files and flows against local D1 with fake adapters | Vitest, Workers pool (version to check) |
| Contract | Adapters against recorded real replies: Beds24 webhook and GET, SwitchBot keyList and errors | Vitest + `test/fixtures` |
| MRZ | Parser and mapping on specimen lines; OCR on specimen images; real phone photos by hand, never committed | Vitest, manual |
| E2E | Open link → check-in → code shown → guide → report problem; admin smoke; check-in CSP header; 320/768/1024/1440 px screenshots; axe; keyboard; reduced motion | Playwright |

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
| 9 | Is `waitUntil` usable in TanStack server routes? Is the Workers rate-limiting binding available? | Webhook, rate limits |
| 10 | tesseract.js 7 CSP needs; camera in the Airbnb and Booking.com in-app browsers; offline pages there and in Safari after 7 days without a visit | Document scan, offline |
| 11 | Domain for the guest and admin hostnames and for Resend | Deploy |
| 12 | Building entrance access method; one lockbox per building or per apartment | Access points |
| 13 | Check-in and check-out times | Code windows |
| 14 | ЕСТИ questions (children, BG/EU fields, place ids, how UPD and DEL are matched, room moves, price) | [data-model.md](data-model.md#open-questions) |
| 15 | Do API info-item writes fire a Beds24 webhook? What does an Auto Action do when switched on for bookings that already meet its conditions? | Loop safety, cut-over |
