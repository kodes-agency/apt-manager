# Architecture

Status: agreed direction, 2026-11-21. Items marked **verify** are assumptions to confirm in
phase 0 (see [roadmap](roadmap.md)).

## 1. Principles

1. **Business rules are plain TypeScript.** They know nothing about Cloudflare, the database, the
   web framework or any vendor. Everything external sits behind an interface.
2. **One place enforces the customer boundary.** No query runs without an organization context.
3. **Converge, don't chain.** Recurring jobs compare what should be true with what is true and fix
   the difference. Nothing depends on a single event arriving.
4. **Build for one organization, structure for many.** Later features must be additions, not
   rewrites.
5. **Few moving parts in the alpha.** A service is added when a real need appears.

## 2. Stack

| Concern | Choice | Alpha | Later |
|---|---|---|---|
| Web framework | TanStack Start (React) | Guest app, console | |
| Runtime and hosting | Cloudflare Workers | Three Workers | |
| Database | Postgres on Neon, Frankfurt, reached through Hyperdrive | Yes | Row-level security switched on before the first outside customer |
| Database access | Drizzle ORM and migrations | Yes | |
| Login | Better Auth (organizations, two-factor) | Owner only | Roles, invitations, Stripe billing |
| Scheduled work | Cron Triggers | Yes | Queues for fan-out, Workflows for long multi-step work |
| Files | R2 | Photos, videos | Cloudflare Images if resizing in the browser is not enough |
| Email | Resend | Host alerts | Guest emails where platform rules allow |
| Abuse protection | Workers rate limiting | Guest link routes | Turnstile on public forms |
| Customer domains | — | — | Cloudflare for SaaS |
| Errors and logs | Sentry, Workers logs | Yes | |
| Validation | Zod at every boundary | Yes | |
| Tests | Vitest, Playwright | Yes | |
| Repo tooling | pnpm workspaces, Turborepo, ESLint, Prettier, dependency-cruiser | Yes | |

Why not Payload CMS or Next.js on Railway: see [decisions](decisions.md).

## 3. System overview

```text
        Guest's phone                         Host's phone or laptop
              │                                        │
      stay.<domain>/s/<token>                    app.<domain>
              │                                        │
   ┌──────────▼──────────┐                 ┌───────────▼──────────┐      ┌──────────────────────┐
   │ apps/guest (Worker) │                 │ apps/console (Worker)│      │ apps/jobs (Worker)   │
   │ guest app, offline  │                 │ host app, login      │      │ cron: sync calendars │
   └──────────┬──────────┘                 └───────────┬──────────┘      │ reconcile door codes │
              │                                        │                 │ purge guest data     │
              └────────────────┬───────────────────────┴─────────────────┴──────────┬───────────┘
                               │            all three import the same packages      │
                     ┌─────────▼──────────────────────────────────────────────────────▼─────┐
                     │ packages/domain   business rules and use cases (no I/O)               │
                     │ packages/db       schema, migrations, organization-scoped repositories │
                     │ packages/integrations   iCal, SwitchBot, ЕСТИ, Resend, R2              │
                     └─────────┬───────────────────────────────┬────────────────────────────┘
                               │                               │
                    Hyperdrive → Neon Postgres (EU)      R2 · SwitchBot API · Resend · platform iCal feeds
```

## 4. Repository layout

```text
apt-manager/
├── apps/
│   ├── guest/                        Guest app (TanStack Start → Worker)
│   │   ├── src/
│   │   │   ├── routes/               File routes. Thin: resolve data, render a feature
│   │   │   │   ├── __root.tsx
│   │   │   │   ├── index.tsx         Landing for visitors without a stay link
│   │   │   │   └── s.$token/         Everything behind one stay link
│   │   │   │       ├── route.tsx     Resolves the token to a stay; layout and navigation
│   │   │   │       ├── index.tsx     Home; content depends on the stage of the stay
│   │   │   │       ├── check-in.tsx
│   │   │   │       ├── access.tsx
│   │   │   │       ├── guides.index.tsx
│   │   │   │       ├── guides.$guideId.tsx
│   │   │   │       └── help.tsx
│   │   │   ├── features/             One folder per guest feature: components, server
│   │   │   │   ├── stay/             functions, hooks, feature styles
│   │   │   │   ├── check-in/
│   │   │   │   ├── access/
│   │   │   │   ├── guides/
│   │   │   │   └── help/
│   │   │   ├── server/
│   │   │   │   ├── container.ts      Wires repositories and adapters into use cases
│   │   │   │   ├── stay-session.ts   Token → stay and organization; rate limiting
│   │   │   │   └── env.ts            Typed Cloudflare bindings and secrets
│   │   │   ├── pwa/                  Service worker, manifest, offline cache rules
│   │   │   └── styles/               App-level styles; tokens come from packages/ui
│   │   ├── public/
│   │   ├── e2e/                      Playwright tests
│   │   ├── vite.config.ts
│   │   └── wrangler.jsonc
│   │
│   ├── console/                      Host app (TanStack Start → Worker)
│   │   ├── src/
│   │   │   ├── routes/
│   │   │   │   ├── __root.tsx
│   │   │   │   ├── login.tsx
│   │   │   │   ├── api/              Better Auth handler
│   │   │   │   └── _app/             Signed-in layout
│   │   │   │       ├── today.tsx
│   │   │   │       ├── reservations.index.tsx
│   │   │   │       ├── reservations.$reservationId.tsx
│   │   │   │       ├── places.index.tsx
│   │   │   │       ├── places.$propertyId.tsx
│   │   │   │       ├── units.$unitId.tsx
│   │   │   │       ├── guides.index.tsx
│   │   │   │       ├── guides.$guideId.tsx
│   │   │   │       ├── registrations.tsx
│   │   │   │       ├── problems.tsx
│   │   │   │       └── settings.tsx
│   │   │   ├── features/
│   │   │   │   ├── today/
│   │   │   │   ├── reservations/
│   │   │   │   ├── places/
│   │   │   │   ├── access/
│   │   │   │   ├── guides/           Library and block editor
│   │   │   │   ├── registrations/
│   │   │   │   ├── problems/
│   │   │   │   └── settings/
│   │   │   ├── server/
│   │   │   │   ├── container.ts
│   │   │   │   ├── auth.ts           Better Auth setup
│   │   │   │   ├── org-context.ts    Session → organization and permissions
│   │   │   │   └── env.ts
│   │   │   └── styles/
│   │   ├── e2e/
│   │   ├── vite.config.ts
│   │   └── wrangler.jsonc
│   │
│   └── jobs/                         Scheduled work (plain Worker, no UI)
│       ├── src/
│       │   ├── index.ts              scheduled() picks the job for each cron; fetch() takes webhooks
│       │   ├── webhooks/
│       │   │   └── beds24.ts         Verify, then import the changed bookings
│       │   ├── schedules/
│       │   │   ├── sync-reservations.ts  every 15 min: Beds24 pull and calendar feeds
│       │   │   ├── reconcile-access.ts   every 5 min
│       │   │   └── purge-guest-data.ts   daily
│       │   ├── container.ts
│       │   └── env.ts
│       └── wrangler.jsonc
│
├── packages/
│   ├── domain/                       Business rules. No I/O, no framework imports
│   │   └── src/
│   │       ├── shared/               Ids, Result, Clock, errors, dates, locales
│   │       ├── orgs/                 Organization, members, roles, permissions
│   │       ├── properties/           Property, unit, listing
│   │       ├── reservations/         Reservation life cycle, calendar event rules
│   │       ├── policy/               Rule sets per booking platform and country
│   │       ├── checkin/              Guest party, guest details, house-rules acceptance
│   │       ├── access/               Access points, grants, code rules, show rules
│   │       ├── compliance/           Guest registrations and their formats (bg-esti)
│   │       ├── content/              Guides, blocks, attachments, visibility
│   │       ├── feedback/             Problem reports (ratings later)
│   │       └── notifications/        Host alerts: triggers and wording
│   │
│   ├── db/
│   │   ├── src/
│   │   │   ├── schema/               One file per business area, plus auth.ts
│   │   │   ├── repositories/         Implement the domain's repository interfaces
│   │   │   ├── tenant.ts             withOrg(): transaction with the organization set
│   │   │   ├── crypto.ts             Field encryption for ID data, codes, credentials
│   │   │   ├── client.ts             Builds the database client from a connection string
│   │   │   └── index.ts
│   │   ├── migrations/               Generated SQL, committed
│   │   ├── seed/                     Local and demo data
│   │   └── drizzle.config.ts
│   │
│   ├── integrations/                 One folder per outside system
│   │   └── src/
│   │       ├── beds24/               Reservation source: API V2 pull, webhooks, guest-link write-back
│       ├── ical/                 Fetch and parse feeds; classify events per platform
│   │       ├── switchbot/            Door-code provider
│   │       ├── esti/                 ЕСТИ upload-file writer (machine channel later)
│   │       ├── resend/               Email sender
│   │       └── r2/                   File storage, signed upload URLs
│   │
│   ├── ui/                           Design system shared by both apps
│   │   └── src/
│   │       ├── tokens/               Colours, type scale, spacing, motion as CSS variables
│   │       ├── components/           Button, field, card, sheet, …
│   │       └── blocks/               Renderers for guide blocks (used by guest and editor preview)
│   │
│   ├── i18n/                         Bulgarian and English messages, locale helpers
│   └── config/                       Shared tsconfig, ESLint, Prettier, Vitest presets
│
├── docs/
├── .github/workflows/                Lint, typecheck, test, build, migrate, deploy
├── .dependency-cruiser.cjs           Import rules from section 6
├── turbo.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── package.json
```

Route file names follow TanStack Router's conventions; **verify** the exact names when the apps
are scaffolded. Added later without moving anything: `apps/console/src/routes/_platform/` (back
office), `packages/integrations/src/seam/`, `packages/domain/src/billing/`.

### Inside one business area

Every folder in `packages/domain/src/` has the same shape:

```text
reservations/
├── index.ts          The only file other code may import
├── model/            Types and pure rules: reservation.ts, calendar-event.ts, status.ts
├── use-cases/        One file per action: sync-listing-calendar.ts, confirm-pending.ts,
│                     add-manual.ts, cancel.ts
├── ports.ts          Interfaces this area needs from outside: ReservationRepo, CalendarFeed
└── *.test.ts         Unit tests next to the code they test
```

A use case is a function that receives its ports as arguments and returns a result. It never
imports a database client or a vendor SDK.

### Inside one app feature

```text
apps/console/src/features/reservations/
├── components/       ReservationCard.tsx, CopyLinkButton.tsx
├── server.ts         Server functions: validate input, build org context, call a use case
├── queries.ts        Query keys and loaders
└── reservations.css
```

## 5. The interfaces that matter

Only things with real outside I/O or more than one implementation get an interface.

```ts
// access: one per lock vendor. SwitchBot now; Seam or others later.
interface AccessProvider {
  listCodes(point: AccessPointRef): Promise<ProviderCode[]>
  createCode(point: AccessPointRef, code: { name: string; pin: string; startsAt: Date; endsAt: Date }): Promise<void>
  deleteCode(point: AccessPointRef, providerCodeId: string): Promise<void>
}

// reservations: Beds24 API and iCal now; more channel managers later.
interface ReservationSource {
  pull(account: SourceAccountRef, since: Date): Promise<SourceResult> // bookings, or a typed failure
  parseWebhook(request: Request): Promise<SourceBooking[]>             // sources without webhooks return []
  writeGuestLink?(booking: SourceBookingRef, url: string): Promise<void>
}

// compliance: ЕСТИ upload file now; ЕСТИ machine channel and other countries later.
interface RegistrationChannel {
  export(batch: RegistrationBatch): Promise<ExportedFile>
}

interface EmailSender { send(message: EmailMessage): Promise<void> }
interface MediaStore { createUploadUrl(input: UploadRequest): Promise<SignedUpload> }
```

## 6. Import rules

Enforced by dependency-cruiser in CI.

| From | May import |
|---|---|
| `apps/*` | any package |
| `packages/domain` | nothing outside itself except Zod |
| `packages/db` | `domain` |
| `packages/integrations` | `domain` |
| `packages/ui` | `i18n` |
| A domain area | Another area's `index.ts` only, and only as listed below |

Which area may import which. Every area may also import `shared`.

| Area | May import |
|---|---|
| `orgs`, `policy`, `notifications` | — |
| `properties` | `orgs` |
| `content` | `properties` |
| `reservations` | `properties`, `notifications` |
| `checkin` | `reservations`, `policy` |
| `access` | `properties`, `reservations`, `checkin`, `notifications` |
| `compliance` | `properties`, `reservations`, `checkin` |
| `feedback` | `reservations`, `policy`, `notifications` |

No cycles. `apps/guest` must never import a console feature, and the reverse.

## 7. Customer separation

- Every table except login tables has `organization_id`.
- Repositories are created with an organization context and add the filter themselves. Application
  code cannot build an unscoped repository.
- `withOrg(orgId, fn)` opens a transaction and sets the organization on the database session.
  Row-level security can then be switched on by a migration, without touching application code.
  **Verify** that a session setting inside a transaction works through Hyperdrive.
- Where the organization comes from:
  - Console: the signed-in user's active organization.
  - Guest app: the stay link. Resolving a token is the single lookup that runs without an
    organization, and it lives in one function.
  - Jobs: loop over organizations; each unit of work runs inside `withOrg`.
- A test for every repository creates two organizations and proves that neither can read or change
  the other's rows.

## 8. Main flows

### Beds24 (webhook, and a pull every 15 min)
1. A webhook names changed bookings; the job fetches them through the API. The pull lists bookings
   modified since the last successful pull, so a missed webhook costs at most 15 minutes.
2. Each booking is upserted by its Beds24 id: confirmed, dates changed or cancelled. A cancellation
   follows the same protection as "missing from the calendar": never revoke a shown code
   automatically when the stay is near.
3. A new reservation gets its stay link, and the link is written into the Beds24 booking for the
   automatic message.

### Calendar sync (every 15 min)
1. For each listing, fetch and parse the feed. A network error or an unparsable feed is a failed
   fetch: nothing changes, a failure counter goes up, the host is alerted after repeated failures.
2. Store each event by its UID. Classify it for the platform: reservation, block or unknown.
3. New reservation events create reservations (confirmed for Airbnb, pending otherwise). Events
   that mirror an existing reservation are linked and ignored.
4. Changed dates update the reservation.
5. Events absent from three successful fetches in a row follow the "missing from the calendar"
   rules in the [product spec](product-spec.md).

### Door-code reconcile (every 5 min, and right after check-in completes)
1. Work out the codes that **should** exist: one per provider access point for every confirmed
   stay that has completed check-in or arrives within 48 hours, and has not ended.
2. Ask each keypad which codes **do** exist.
3. Create what is missing. Mark as confirmed what is present. Delete codes we created that should
   no longer exist.
4. Record every attempt. Raise an alert when a code is unconfirmed 24 hours before arrival, when
   a deletion keeps failing, or when the keypad's hub is offline.

Codes are named after the grant, so the job recognises its own codes and never touches codes the
host made in the SwitchBot app. Every code has an end time, so it expires even if deletion fails.

### Check-in (guest app)
1. Resolve the stay link. Load the rule set for the booking platform and country; it decides
   which fields the form shows.
2. Validate and save each guest. ID fields are encrypted before they reach the database.
3. Record house-rules acceptance. Mark check-in complete.
4. Create registration records for the guest register. Trigger a door-code reconcile for the stay.

### Registration export (console)
1. Collect pending registration records.
2. Write the ЕСТИ upload file and send it to the browser. The file is not stored.
3. Mark the records exported; the host marks the batch submitted after uploading it.

### Purge (daily)
Delete ID fields of guests whose retention date has passed. Keep the stay and non-personal counts.

## 9. Security

- Console: email and password plus authenticator app; sessions in the database.
- Guest link: 128-bit random token, only its hash is stored; rate-limited per address; expires
  14 days after check-out; never returns ID data.
- Encrypted fields: document number, personal number, door codes, static codes, vendor
  credentials. The key is a Worker secret, with a key id stored beside each value for rotation.
- Audit log for viewing or exporting ID data, releasing access without check-in, and changing
  access settings.
- Content security policy and standard security headers on both apps.
- No secrets in the repository. Each Worker checks its required secrets at start.

## 10. Environments and delivery

| Environment | Workers | Database |
|---|---|---|
| Local | Wrangler dev | Postgres in Docker |
| Staging | `*-staging` Workers | Neon branch `staging` |
| Production | Production Workers | Neon branch `main` |

- CI on every pull request: format, lint, import rules, typecheck, unit and integration tests,
  build.
- Merge to `main`: run migrations against Neon directly (not through Hyperdrive), then deploy the
  three Workers.
- Dependencies are pinned to exact versions.

## 11. Testing

| Level | What | Tool |
|---|---|---|
| Unit | Domain rules and use cases, with in-memory ports | Vitest |
| Integration | Repositories against real Postgres, including the two-organization tests | Vitest |
| Contract | Each adapter against recorded real responses: iCal feeds from the owner's listings, SwitchBot replies | Vitest |
| End to end | Guest path and host path in a browser, at 320, 768, 1024 and 1440 px, with accessibility checks | Playwright |

Tests are written first. Target coverage is 80% or more.

## 12. Known risks

| Risk | Mitigation |
|---|---|
| SwitchBot's API is unreliable and its keypad list may omit time-limited codes | Hardware test first in phase 0; reconcile loop; fallback access point; host alerts |
| TanStack Start reached 1.0 only on 13 October 2026 | It holds no data; business rules are framework-free; versions pinned |
| Cloudflare-specific services create lock-in | Only cron is used in the alpha; all vendor code is in `apps/*` and `packages/integrations` |
| ЕСТИ's machine channel may need a fixed IP address | A small relay with a fixed address, only if required |
| Booking-platform rules change | Rule sets are data, not code |
