# Phase 0 results

Results of the proof tests in [roadmap.md](../roadmap.md#phase-0-proof-tests-about-810-days). Newest first.

## P0.3 MRZ scan on the owner's phone (2026-11-24 to 2026-12-07)

The spike in `spikes/mrz-scan` is a live, guided in-page scanner. Since [decision 77](../decisions.md#changes-after-the-mrz-spike-2026-12-07)
it reads only the code lines and works out the date of issue for Bulgarian documents.

| Check | Result |
|---|---|
| Unit tests | 163 of 163 pass |
| Live-scanner end-to-end tests (desktop browser with a fake camera) | 18 of 18 pass |
| Public specimens | 8 of 8 read, 8 of 8 dates of issue correct |
| Degraded specimens (blur, glare, tilt) | 20 of 20 with no wrong date of issue |
| Owner's iPhone, 2026-12-07, through the Tailscale URL | Worked. The formal count for success criterion 7 (8 of 10 scans valid on the first or second try) was not recorded |
| Airbnb and Booking.com in-app browsers | **Not tested yet** (spec question 17) |

**Decision 2026-12-07:** scanning is committed for v1. The typed form stays as the permanent fallback, and a blocked
camera first gets an "open in your browser" hint
([guest journey review](guest-journey-review.md), G16 and G20).

## P0.4 part 1: app skeleton on Railway (2026-12-07)

Setup:
- Railway project `apt-manager`, environment `production`, region `europe-west4-drams3a` (Netherlands) for both
  services.
- Services: `web` (this repository, built by Railpack, Node 22, pnpm 12.26.0 pinned in `packageManager`) and
  `Postgres` (Railway Postgres 18 with a volume).
- Variables on `web`: `DATABASE_URL` as a reference to `${{Postgres.DATABASE_URL}}`; `BEDS24_WEBHOOK_SECRET`
  (64 hex characters; the copy lives in the gitignored `.secrets/railway-app.env`); `NODE_ENV=production`.
- Service settings: pre-deploy `pnpm db:migrate`, start `pnpm start`, health check `/healthz` with a 60 s timeout.

| Check | Result |
|---|---|
| 1. Server-rendered page on the Railway domain | **Pass** on the Railway domain. The custom domain waits for O15 |
| 2. Migrations as the pre-deploy command | **Pass** for "the migration applies on deploy" (log: `migrations applied successfully`). The two-table transaction test is still to do |
| 9. Beds24 webhook route with the secret header | **Pass** with synthetic requests: no secret → 401, bad JSON → 400, valid → 200 in about 100 ms and a row in `beds24_webhook_event`. Real Beds24 webhooks wait for P0.2 |
| Health check | `/healthz` answers 200 `ok` when Postgres answers `select 1`, 503 otherwise |

Findings:
- **`railway.json` and `railway.toml` are no longer read** (cutoff 2026-12-01). A `railway.json` was deployed and
  ignored. Service settings are set on Railway instead; moving them into Railway's code config
  (`.railway/railway.ts`) is left for later and needs the owner to approve each `railway config apply`.
- `railway environment edit --service-config …` answered "No changes to apply" and saved nothing, with CLI 5.43.3 and
  5.78.0. A JSON patch on standard input worked. Check the result with `railway environment config --json`.
- The test left one row in `beds24_webhook_event`: booking id 1, channel `spike-test`.
