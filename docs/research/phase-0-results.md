# Phase 0 results

Results of the proof tests in [roadmap.md](../roadmap.md#phase-0-proof-tests-about-810-days). Newest first.

## P0.3 MRZ scan on the owner's phone (2026-11-24 to 2026-12-07)

The spike (`spikes/mrz-scan`, since deleted and in git history; `pnpm bench:mrz` measures the reader now) is a live, guided in-page scanner. Since [decision 77](../decisions.md#changes-after-the-mrz-spike-2026-12-07)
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

## P0.4 part 4: hand-written service worker (2026-12-07)

`public/sw.js` (plain JavaScript, no `vite-plugin-pwa`):
- **Saved:** only an allowlist, which is guest pages (`/s/…`, phase 1) and the phase 0 test page `/offline-check`.
  The owner uses the same phone for the admin, so nothing else is ever saved.
- **Pages:** network first. A page answered online is saved, one copy per path whatever the query string, never
  over a newer copy. With no connection, a 5xx (Railway's 502 during a redeploy) or no answer within 4 s, the saved
  copy is shown with a `<meta name="saved-copy">` marker, so the page knows it may be out of date. A slow answer
  still refreshes the copy in the background, and a 403, 404 or 410 deletes it.
- **Built files** (`/assets/*.js`, `.css`, `.woff2`): cache first. A file that fails to save does not undo the
  page.
- **Never saved:** redirected or cross-origin responses, or responses marked `no-store`.
- **Not touched:** byte-range requests (video) and anything but GET.
- **First visit:** the page loads its files before the worker exists, so it calls `saveForOffline()` (`src/pwa/`).
  The worker then saves the sender's own page, never a URL from the message, unless the navigation has just saved
  it, plus up to 60 built files. `saveForOffline()` also asks the browser to keep the storage
  (`navigator.storage.persist()`).
- **Server headers** (`src/start.ts`): admin pages, auth answers and server function results carry
  `Cache-Control: no-store`. Saveable pages carry `private, no-cache`, so the browser's own cache never hands
  the worker an old page.

| Check 10 | Result |
|---|---|
| Desktop Chromium and WebKit (Playwright, production build) | **Pass** (`test/e2e/offline.e2e.test.ts`, 9 tests per browser, stable over 3 runs). A page visited once shows the saved copy when the server is unreachable, answers 502, or does not answer (within 4 s). Online, a reload is always fresh, unlike both the first visit and the saved copy. Query strings share one saved copy. A 410 deletes the copy, and a `no-store` page is not saved. A save request sent from an admin page is refused, and no admin page is ever in the caches |
| Owner's iPhone, main browser, airplane mode | **To do** (owner): open `/offline-check` once and wait for "Saved on this phone". Then turn on airplane mode and reload; the page should say "this is the saved copy" |
| Airbnb and Booking.com in-app browsers (iOS, Android where available) | **To record** (owner) |
| Safari after more than 7 days without a visit | **To record** (owner): visit `/offline-check` once now, then reload in airplane mode after 8 days |

Findings:
- **Playwright's offline switch (`context.setOffline`) is not usable here.** It breaks pages served by a service
  worker in WebKit ("internal error") and leaves `navigator.onLine` true in Chromium. The tests put a proxy in
  front of the server and switch it between cut, 502, hang, 410 and no-store.
- **Two reviews, no critical findings.** Fixed:
  - A failed cache write (storage full on iOS) made an online page fall back to the saved copy.
  - A hanging network kept the page blank.
  - A list of never-saved paths stood in for an allowlist.
  - Redirected responses could be saved.
  - A 502 skipped the saved copy.
  - The worker trusted a URL in the message.
  - Query strings were part of the cache key.
  - A version bump would have deleted saved door codes.
  - Each visit fetched the page twice.
  - The page guessed "saved copy" from a failed save instead of being told.
  - A test that could not fail.
- **Open for phase 1:**
  - **Door code freshness.** A connection slower than 4 s shows the saved copy, now marked, while online. The
    access page must show the marker as "this code may be out of date" and fetch the code itself, with "as of
    HH:MM", rather than rely on the saved HTML.
  - **Client-side navigation.** Pages reached through the router do not go through the worker's navigation
    handler, so they are not saved as HTML. The guest app must save the data those pages need, or load its
    offline pages in full.
  - **Replaced links.** A replaced link or finished stay should answer 410, not redirect, so the saved copy is
    deleted. A redirect keeps it, because the guest app may redirect a link to the current stage.
  - Saved built files from old deploys are never pruned.

## P0.4 part 3: scheduled jobs (2026-12-07)

Jobs run inside the always-on web service (app sleeping is off, one replica). croner 10.0.1 is started by a Nitro
plugin (`src/flows/scheduled/`), and every run goes through `runJob` with a lease in the new `job_lease` table
(migration 0003). This avoids a second Railway service and a second build per deploy.

| Check 3 | Result |
|---|---|
| Runs locally | **Pass**: the production build against a throwaway database logged `job_done` at 18:35:00 and 18:50:00 UTC |
| A run that overlaps is skipped | **Pass**. Across containers: a second built server whose lease was held by "another container" logged `job_skipped` at the same mark, while the free one logged `job_done`. Concurrent runs against real Postgres: one does the work and the other is skipped (`lease.db.test.ts`). In one process: croner's `protect` skips the mark and logs `job_skipped` (`scheduler.test.ts`) |
| Runs in production | **Pass**: deployment `a9a4d3b3` logged `job_done` for `every-5-minutes` at 18:55:00 UTC |

Findings:
- **Nitro's own scheduled tasks were dropped.** Its cron timers keep the process alive, and srvx takes over SIGTERM
  without exiting, so the server never stopped. On Railway every deploy would have left the old container running
  until it was killed. croner's `unref` fixes it. The end-to-end suite now fails if the built server is still
  running 15 s after SIGTERM.
- The review found no critical or high problems. Fixed from it: the Postgres pool had no `error` listener, so an
  idle connection dropping (a Postgres restart) would have ended the process; it is now logged as
  `db_idle_connection_lost`. Open for phase 1: the lease lasts 10 minutes with no renewal, so a job that can run
  longer needs renewal or its own lease length.

## P0.4 part 2: admin login, CSRF and transactions (2026-12-07)

Better Auth 1.7.29 with `@better-auth/passkey` 1.7.29 (1.7.30 was too new for pnpm's release-age rule). Tested
locally against throwaway Postgres databases; the end-to-end suite runs the production build, with the server on
`http://localhost` and the browser origin `https://…` as behind Railway's edge.

| Check | Local result |
|---|---|
| 2. Transaction over two tables | **Pass** (`transaction.db.test.ts`): both rows commit; a thrown error or a foreign-key error (23503) leaves neither |
| 5. Owner sign-in | **Pass** (`auth.db.test.ts`, `admin-auth.e2e.test.ts`, `create-owner.db.test.ts`): sign-up closed in the app and in the database; the password alone never gives a session; wrong code 401, right code 200; a recovery code works once; "trust this device" 400; the 4th wrong password from one address in 10 s gets 429 while another address still gets 401; TOTP secret and recovery codes encrypted at rest; adding a passkey needs a sign-in from the last 10 minutes; unused auth endpoints 404 |
| 6. Admin server function needs the owner session | **Pass**: no session, a guest page's referer or a made-up cookie → 401 with nothing about the owner; the owner's session → 200 |
| 7. CSRF | **Pass**: cross-site calls → 403 even with the owner session, also when the Origin is ours but `Sec-Fetch-Site` says cross-site; a foreign Origin without `Sec-Fetch-Site` → 403; our public origin → reaches Better Auth; webhooks skip the check and are judged by their secret |
| Security headers | **Pass** on pages, 404 pages, refused auth endpoints and refused server function calls |
| Owner set-up script | **Pass**: one run creates the owner with the authenticator app on and writes the secrets only to a file readable by the owner; nothing secret on screen; a second run is refused before writing a file |

Suites on 2026-12-07: unit 38 of 38, database 14 of 14, end to end 21 of 21; format, lint and types clean.

Review findings (security review twice, test-quality review, deploy review): no critical or high findings left.
Accepted for now, low:
- Sessions slide for 7 days with no absolute cap.
- A TOTP code can be reused within its 90-second window (Better Auth keeps no used-code list).
- The rate limit is held in memory, so a restart resets it. One instance, so it holds otherwise.
- The authenticator app is not confirmed with a first code during set-up; the owner checks it at the first sign-in.
- `DATABASE_URL` with `sslmode=no-verify` is accepted (needed for Railway's self-signed certificate from a laptop).

Production, deployment `e50c0e18` on 2026-12-07 (variables `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` added on
`web`; migrations 0001 and 0002 applied by the pre-deploy command). Probed from a laptop with synthetic requests,
before any owner account exists:

| Check | Production result |
|---|---|
| `/healthz`, `/admin` → `/admin/login` | **Pass**: 200; 307 |
| Security headers on the login page and on a 404 | **Pass**: HSTS, `nosniff`, `DENY`, `frame-ancestors 'none'`, referrer and permissions policies |
| 6. Server function without a session, or with a made-up cookie | **Pass**: 401, with the headers |
| 7. Cross-site server function call; cross-site sign-in with our own Origin; foreign Origin without `Sec-Fetch-Site` | **Pass**: 403 `Forbidden` each |
| Sign-up | **Pass**: 404 |
| Webhook from a cross-site page | **Pass**: judged by its secret (wrong secret → 401) |
| Railway's edge overwrites `X-Real-IP` | **Pass**: four wrong passwords, each with a different made-up `X-Real-IP` and `X-Forwarded-For`, gave 401, 401, 401, 429, so the limit keyed on the real address |

Owner created in production on 2026-12-07 at about 20:31 UTC: `pnpm owner:create` from a laptop through a
temporary Railway TCP proxy on Postgres (`sslmode=no-verify`), with the proxy removed straight after. With the
proxy gone, a Postgres login on the old port is reset. The sign-in file is in the gitignored `.secrets/` folder,
readable only by the owner. One sign-in against the live site, scripted from the setup key:

| Check | Production result |
|---|---|
| 5. Password, then authenticator code | **Pass**: the password gives only the second-factor cookie, no session; the code gives a session for the owner, with the authenticator app on |
| Sign-out | **Pass**: no session afterwards |

Still to do for check 5 (owner, on the iPhone): add the setup key to the authenticator app, sign in at
`/admin/login` with the password and a code, and add a passkey on the Security page. Then move the file to the
password manager and delete it (O20). The recovery codes were shown once in an agent session's output while
being checked. The password step still guards them, but replace them when a way to make new ones exists
(the endpoint is not served; it would need a script against the database).

Note for later database access from this laptop: the local DNS (through Tailscale) answers
`monorail.proxy.rlwy.net` with a private address, so the proxy looks dead. Resolve it with a public resolver
(`dig @1.1.1.1`) and connect to that IP.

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
