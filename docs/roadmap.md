# Roadmap

**apt-manager v1.** Status: plan of 2026-11-22, after the rescope to a personal app
([decision 1](decisions.md#scope-and-product)), revised after the doc review the same day and
again on 2026-12-07 (hosting moved to Railway, decision 78; the live MRZ scanner, decisions 77, 93 and 96; the
owner's answers to the [guest journey review](research/guest-journey-review.md), decisions 79–102). It
replaces the SaaS-era roadmap in [archive/saas-plan-2026-11-21/](archive/saas-plan-2026-11-21/roadmap.md).

Related: [product spec](product-spec.md) (what v1 does) · [decisions](decisions.md) (why) ·
[research notes](research/).

How to read this roadmap:
- Durations are **estimates in focused working days for one developer**. *Assumption:* the owner
  works on it close to full time. They are not calendar promises.
- **Proposal** marks a threshold or procedure suggested here that the owner has not yet accepted.
- Uncertain outside facts are listed in [Open questions](#open-questions), not stated as fact.

## At a glance

| Phase | What | Estimate | Done when |
|---|---|---|---|
| Interim | Manual process for bookings from 1 Dec 2026 | Until phase 1 is live | Phase 1 cut-over |
| 0 | Proof tests: SwitchBot keypad, Beds24 API, live MRZ scanner on the owner's phone (done, three checks left), stack spike on Railway (part 1 done), ЕСТИ CSV proof | 8–10 days | All five tests pass, or the owner agrees a design change |
| 1 | Guest link, online check-in with the MRZ scanner, ЕСТИ export, door codes, admin, alerts. Nothing yet for the stay, check-out or after-stay stages (decision 85) | About 45 days (9–10 weeks with some slack); the 2026-12-07 decisions add about 2.5 days of that | Shadow week is clean and the first real stays use the app |
| 2 | Guidebook: block editor, English and Bulgarian, offline | About 2 weeks | Both apartments' guides are published and work offline |
| 3 | Problem reports and hardening | About 1.5 weeks | The [success criteria](product-spec.md#8-success-criteria) start counting |

Total: about 13–14 weeks of focused work, before the 2026-12-07 additions to phase 1 (about half a week more). *Assumption:* started on 23 Nov 2026 at near full time,
phase 1 goes live in the second half of February 2027 and phase 3 ends in March 2027. The December
holidays are not counted. The earlier estimate (5–6 weeks for phase 1, go-live in January) did not
add up: its items alone were 33 days, and the review added required work (owner guest entry,
alerts for missing check-ins, the "Code not working?" button, CSP, job monitoring, no-shows).

**If the owner wants an earlier go-live** (*proposal*, owner decides), these can move from phase 1
to phase 3, saving about 3 days: the "did not arrive" and "left early" actions (the owner corrects
ЕСТИ in the portal meanwhile), the daily battery check, the alerts page (alerts are still sent),
and the screenshot set in 1.12.

Three rules set the order:
1. **Test the riskiest outside systems first**, on the real devices and accounts. Beds24 and
   SwitchBot have no sandbox.
2. **Tests first for risky logic:** door-code timing and the reconciler, Beds24 sync and room
   allocation, ЕСТИ export, check-in validation and MRZ parsing.
3. **Legal duty and getting in come before comfort.** Check-in, ЕСТИ and door codes ship before
   the guidebook.

## Interim process (from 1 Dec 2026 until phase 1 is live)

Bookings are accepted from 1 Dec 2026; November is blacked out in Beds24. Until the app is live
(about the second half of February 2027):

| Task | How | When |
|---|---|---|
| Arrival message | A Beds24 Auto Action sends arrival instructions and the **lockbox code** in the platform chat. *Proposal:* send it on the arrival day, to match the app's rule that static codes appear only from that day | Set up before the first arrival (owner action O3) |
| ЕСТИ | The owner registers each guest in the ЕСТИ portal once the guests have arrived. *Proposal:* the first real guests are registered by uploading a hand-made CSV (P0.5) | Arrival day |
| Guest data for ЕСТИ | Only the ЕСТИ-required fields ([decision 8](decisions.md#booking-platform-rules)), and only once the registration notice is in each Airbnb listing (O4). **Decision 91 (2026-12-07):** taken on arrival by the owner or someone on site, not asked in the platform chat | On arrival |
| Door codes | Lockbox only. The owner may also make a per-stay code in the SwitchBot app; the app later ignores codes it did not create ([decision 40](decisions.md#door-access)) | — |
| House information | In the Beds24 message (directions, Wi-Fi) | — |
| Problems | Platform chat | — |

**Interim ЕСТИ procedure** ([decision 91](decisions.md#guest-journey-review-2026-12-07)):
1. O4 is done before the first December booking can arrive (due 30 Nov).
2. The owner or someone on site takes each guest's ЕСТИ fields on arrival: names, date of birth, sex,
   citizenship, document type, number and issuing country, and the ЕГН for Bulgarians. Nothing is asked
   in the platform chat. No 72 h Auto Action asking for ID data is used; if one was set up, switch it off
   (O23).
3. The owner registers the guests on the arrival day (CSV upload or the web form) and keeps no other
   copy.
4. O3, O4 and O18 are due by 30 Nov 2026.

The interim Auto Action also proves that Beds24 delivers messages into each platform chat, which
phase 1 depends on (see P0.2). Every interim guest learns the lockbox code, so it is changed at
cut-over (O19).

**Cut-over (proposal).** Pick a cut-over arrival date and enter it as `links.cutover_on`. The app
writes `GUESTLINK` only for stays arriving on or after it; while the setting is empty (the shadow
week) it creates links but writes none, so no interim stay is touched. The `GUESTLINK` Auto Action
then sends the app link, and the interim lockbox-code Auto Action gets the trigger
"Exclude Booking Info Code = `GUESTLINK`", so no stay receives both kinds of message. Stays arriving earlier finish on the interim
process. P0.2 step 13 checks what an Auto Action does when it is switched on for bookings that
already meet its conditions. Until phase 2 ships, the `GUESTLINK` message text also carries the
directions and Wi-Fi (no lockbox code), so guests between go-live and the guidebook still get house
information. Change the lockbox code at cut-over (O19).

## Phase 0: proof tests (about 8–10 days)

Goal: answer the questions that could change the design before anything is built on them. Results
go into `research/phase-0-results.md`, with the date, device models and raw responses.

Suggested order:

| Day | Work |
|---|---|
| 1 | P0.4 part 1: a deployed Railway service with a webhook route and Postgres, so later tests have an HTTPS endpoint. P0.1 steps 1–3 |
| 2 | P0.1 steps 4–16 at the door. **Do this before 1 Dec, while both apartments are empty** |
| 3–4 | P0.2 (needs the Beds24 invite code, O2) |
| 5–6 | P0.3 remaining checks: the Airbnb and Booking.com in-app browsers and the formal 8-of-10 count (the scanner itself is done) |
| 7–9 | P0.4 remainder: admin auth, bucket, cron, CI, service worker, job monitor, backups |
| At the first December arrivals | P0.5 (about half a day of work plus owner time); P0.2 step 14 |

### P0.1 SwitchBot keypad on the real door (about 2 days, including waiting)

Setup: the token and secret already saved in `.secrets/`. One keypad (A10 or A11). Requests are
signed as in the official code samples (HMAC-SHA256 of token + timestamp + nonce, Base64). Every
test code is `timeLimit` with an end time a few hours ahead, so nothing stays active. Test codes
use the prefix `spike-`, which no reconciler touches.

| # | Step | Pass | If it fails |
|---|---|---|---|
| 1 | `GET /v1.1/devices` | Both keypads, both locks and the hub(s) are listed. Record models, device ids and `keyList` | Fix credentials or hub binding first |
| 2 | `createKey`: type `timeLimit`, name `spike-test-1`, 8-digit PIN, start = now + 10 min, end = now + 3 h | Command accepted (`statusCode` 100) | Record the error code; retry once |
| 3 | Poll `GET /v1.1/devices` every 60 s | Within 5 min the code is in `keyList` with the same name, `status: normal`, and a decrypted `password` equal to the PIN. Must hold in **4 of 5 runs** | Stop: see "If P0.1 fails" |
| 4 | Try the PIN at the door before start, inside the window and after end. Also try **every** code created in this test at the door at least once | Rejected, opens, rejected. Record any code that is listed but rejected | Time windows cannot be trusted: stop and decide. Listed-but-rejected codes: the "Code not working?" button (decision 68) becomes essential |
| 5 | After the end time, read `keyList`; read it again after 24 h | Record whether the code shows `expired` or is gone, and whether it disappears by itself later | Sets the daily cleanup |
| 6 | `deleteKey` a code inside its window, re-read `keyList`, try the PIN. If it is still listed, delete it in the SwitchBot app and try the PIN again | Record whether the API delete works within 15 min, whether the app delete works, and whether the PIN still opens the door after each | Expected to be unreliable. Sets `access.delete_attempts` and the owner's manual delete procedure (decision 66) |
| 7 | Create two codes with the same name | The second is rejected | The reconciler needs another way to recognise its own codes |
| 8 | Make a code by hand in the SwitchBot app | Record whether it is listed. Either way, the reconciler only touches names with its environment prefix | — |
| 9 | Unplug the hub. Try an existing code at the door, then call `createKey` and `GET /v1.1/devices` | The existing code **still opens the door**. The API shows something detectable (for example error 161 or 171), or the new code never appears | If offline cannot be detected, the hub alert uses "code not confirmed after N minutes" instead |
| 10 | Plug the hub back in, wait 15 min, read `keyList` | Record whether the step 9 command ran later or was dropped | If it ran later, the reconciler must expect late codes (unique names prevent duplicates) |
| 11 | Register a webhook (`setupWebhook`) to the spike service on Railway and repeat step 2 | Record whether `createKey` result events arrive | Informational: the design does not depend on SwitchBot webhooks ([decision 39](decisions.md#door-access)) |
| 12 | Count API calls used | Record. A 5-minute reconcile with capped deletes fits well inside the 10,000 calls a day limit | — |
| 13 | `createKey` with start = now − 2 h, end = now + 2 h | Record whether it is accepted, listed and opens the door | Rejected: the start-time clamp to the next full minute (already planned) is required |
| 14 | While a code is listed, create a second code with a different name and the **same PIN** | Record whether it is accepted and opens the door | Rejected: a date change on the same door gets a new PIN, and the owner is alerted (decision 67) |
| 15 | Read the lock and keypad status | Record which devices report `battery` | Sets the daily battery check |
| 16 | Find the maximum number of codes per keypad (SwitchBot app or support; a search snippet said 100) | Record the limit | Sets the 80% alert |

**P0.1 passes** when steps 1–4 pass and step 9 shows that an existing code works with the hub
offline. The other steps are measurements that set reconciler parameters.

**If P0.1 fails** (codes do not show reliably in `keyList`, or windows are not respected), stop
door-code work and decide with the owner between: (a) the owner confirms each code from the admin
after testing it, or (b) the lockbox is the main way in and SwitchBot codes are an extra.

### P0.2 Beds24 API on the real account (about 2 days)

Setup: an invite code with the agreed scopes (O2). Test bookings are manual bookings in the real
rooms A10 or A11 (never in virtual room 761531), on dates inside the 22–30 Nov blackout while it
lasts, otherwise on far-future dates, cancelled right after. *Caution:* while a test booking exists
it may close those dates on the channels.

| # | Step | Pass | If it fails |
|---|---|---|---|
| 1 | `GET /authentication/setup` with header `code` | Returns `token`, `expiresIn` and `refreshToken` on the trial account | Wait until the trial ends (O1). This blocks phase 1 sync, not the other tests |
| 2 | `GET /authentication/token` with header `refreshToken` | A new token | — |
| 3 | `GET /bookings?propertyId=369898&includeInfoItems=true` with every status listed | Bookings come back with `id`, `roomId`, `status`, `subStatus`, `arrival`, `departure`, `numAdult`, `numChild`, `firstName`, `lastName`, `apiReference`, `apiSourceId`, `modifiedTime`. Record the `status` and `subStatus` of every booking, including those already imported from the channels | Names missing: check scopes; a new invite code is needed |
| 4 | Repeat with `modifiedFrom`, a cancelled test booking and different `departureFrom` values | Record whether cancelled and past bookings come back, and the time zone of `modifiedFrom` | Sets the reconcile query |
| 5 | Log the credit headers on every call, in both spellings (`X-FiveMinCreditLimit-Remaining` / `x-five-min-limit-remaining`, `X-RequestCost` / `x-request-cost`) | Cost of one `GET /bookings` and one info-item write is known | Sets the reconcile interval |
| 6 | Set the V2 booking webhook (`twoWithPersonalData`) to the spike service on Railway with a secret custom header. Create, change dates, move A10→A11 and cancel a test booking | One webhook per change within 5 min; the secret header is present; the body has `id`, `status`, `roomId`, `arrival`, `departure`, `modifiedTime`; **the booking id stays the same** after the date change and the move. Record which personal fields are in the body | No webhooks: rely on the pull with a shorter interval |
| 7 | Answer one webhook with HTTP 500 | Record when and how often it is retried | Informational; the app answers 500 when an apply fails (decision 65) |
| 8 | `POST /bookings` with `infoItems: [{code: "GUESTLINK", text: <test URL>}]`, then again with the returned info-item id and new text | First call succeeds and returns an info-item id; the second updates the same item (no second `GUESTLINK`). Record the longest text accepted | Scope error: new invite code with `bookings-personal` write |
| 9 | Watch the webhook endpoint after step 8 | Our own write fires no webhook | If it does, the dedupe must ignore our own writes |
| 10 | Create the Auto Action: trigger Booking, Immediate, status Confirmed and New, "Any Booking Info Code" = `GUESTLINK`, Send Message = "Booking API/Smart Email", `[BOOKINGINFOCODETEXT:GUESTLINK]` in both the Plain text and HTML boxes. Test on a direct booking carrying the owner's email, once with and once without `GUESTLINK` | The email arrives with the real link in it; nothing is sent for the booking without `GUESTLINK`. Record the delay between the write and the email (Auto Action batch latency), and whether the status filter takes two statuses | Fallback: the owner sends links with "copy link" from the admin. Decide before phase 1 |
| 11 | Read `GET /properties?roomId=761531` and record `dependencies.assignBookingsTo`. Ask Beds24 support whether a booking held in 761531 blocks A10 and A11 on Airbnb and Vrbo. Later, record the `roomId` of the first real Booking.com import | `assignBookingsTo` is "first available dependency room"; the first import lands on 761494 or 761495 | Not set: fix the setting. A held booking that does not block A10/A11: the owner must close those nights by hand when alerted (decision 69) |
| 12 | Read `price` and `invoiceItems` on a booking | Record whether they come back with the chosen scopes | Informs the owner's price-source choice (product spec question 8) |
| 13 | Switch an Auto Action on while a test booking already meets its conditions | Record whether it fires for that existing booking | Sets the cut-over steps |
| 14 | When the first real Airbnb, Booking.com and Vrbo bookings arrive in December, record their `status` and whether `new` stays until someone acts on it. Ask Beds24 support what `new` means | Answer known before phase 1 goes live | If channel bookings never use `new`, decision 64 is harmless; if `new` can mean unconfirmed, change the link rule |
| 15 | **Sending the door code in the chat** (decision 94). Try two ways on a test booking: (a) the Beds24 message API, if the API can post a message into a booking's chat; (b) an info item (for example `DOORCODE`) plus an Auto Action that sends `[BOOKINGINFOCODETEXT:DOORCODE]`. Record the delay, and what happens when the info item changes after the Auto Action fired (it fires once per booking) | One way sends the text to the guest once the code is confirmed, with the delay known | Neither works: the code is shown only on the access page and sent by the owner's ready message (decision 67); update decision 94 |
| 16 | **Booking.com approved links** (decision 79). Add the property-branded domain (O15) to Extranet → Messaging preferences → Security settings. On the first real Booking.com booking, send a `GUESTLINK` message and record whether the link arrives and opens for the guest | The link arrives and opens | Blocked: ask Booking.com and the channel manager; the link goes in a message the owner sends by hand. This is a go-live condition for phase 1 |

**P0.2 passes** when steps 1–3, 6, 8 and 10 pass. Steps 14–16 need real platform bookings and finish in
December. Step 16 is a phase 1 go-live condition. Step 15 must be resolved before go-live: one of the two ways works, or the owner accepts the manual fallback and decision 94 is updated.

Delivery **into the platform chats** (Airbnb, Booking.com, Vrbo) cannot be tested without a real
platform booking. It is checked by the interim lockbox Auto Action on the first real bookings, and
again on the first live `GUESTLINK` messages (step 16 for Booking.com).

### P0.3 Live MRZ scanner on the owner's phone (done; three checks left)

The spike `spikes/mrz-scan` (since deleted, in git history; the reader is now `src/modules/mrz` and `pnpm bench:mrz` measures it) is a live, guided in-page camera scanner. It reads only the code lines of an ID
card back or a passport photo page and works out the date of issue from the MRZ expiry for Bulgarian
documents ([decision 77](decisions.md#changes-after-the-mrz-spike-2026-12-07)). It worked on the
owner's iPhone on 2026-12-07. The figures (163 unit tests, 18 end-to-end tests, 8 of 8 public specimens
read, 20 of 20 degraded specimens with no wrong date of issue) are in
[phase-0-results.md](research/phase-0-results.md#p03-mrz-scan-on-the-owners-phone-2026-11-24-to-2026-12-07).

**Committed for v1** ([decision 96](decisions.md#guest-journey-review-2026-12-07)): the typed form stays as the
permanent fallback, and a blocked camera first shows the "open this page in your browser" hint with a
one-tap copy of the link (decision 93).

Still to do:

| # | Check | Pass (proposal) |
|---|---|---|
| 1 | The camera inside the **Airbnb and Booking.com in-app browsers** (iOS and Android where available) | Record whether the camera opens. If it does not, the hint of decision 93 is enough; if the hint is not enough, decide whether a photo fallback is needed |
| 2 | The **formal count** for [success criterion 7](product-spec.md#8-success-criteria): the owner's Bulgarian ID card, 10 scans in normal indoor light | At least 8 of 10 give a check-digit-valid read on the first or second try, and every field matches the card |

| 3 | A Bulgarian ID card **without an end date** (holders 58+), if one is available | Decides the date-of-issue rule (decisions, open question) |

Neither blocks phase 1. The scanner's CSP is known from the spike (`spikes/mrz-scan/scripts/serve.mjs`, in git history; the policy now lives in `src/platform/csp.ts`): `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'` (tesseract with `workerBlobURL: false`), `connect-src 'self'`, `img-src 'self' blob: data:` and `Permissions-Policy: camera=(self)`. There is no `worker-src blob:`. It is applied to the check-in page in item 1.5.

### P0.4 Stack spike on Railway (about 3 days)

Replaces the Workers spike ([decision 78](decisions.md#hosting-change-2026-12-07)). One Railway project in the EU
region, production environment only (decision 75).

| # | Check | Pass |
|---|---|---|
| 1 | TanStack Start built for Node, deployed as a Railway service | A page server-renders on the Railway domain and on the custom domain (O15) |
| 2 | Railway Postgres; Drizzle at an exact version; `drizzle-kit` migrations run as the pre-deploy command | The migration applies on deploy. A transaction writing two tables commits both rows, and a forced failure leaves neither |
| 3 | Scheduled jobs: a Railway cron service (or a scheduler in the always-on app) every 5 minutes | Runs locally and in production (seen in the logs); a run that overlaps the previous one is skipped |
| 4 | Railway bucket (EU). Upload a phone video of about 50 MB through the app and serve it back through an app route that answers range requests with 206. Make a thumbnail of a photo with `sharp` | Upload works; the video plays and seeks on the owner's iPhone; the thumbnail is generated |
| 5 | Better Auth: one owner account with a passkey and an authenticator app (TOTP) as backup; sign-up closed after the owner's account | Login asks for the second factor; a new sign-up is refused |
| 6 | Session check in a function middleware on one admin server function and one admin route | A call to `/_serverFn/<id>` without a valid owner session is refused, including one sent from a guest page. With a valid session it works |
| 7 | CSRF | If `src/start.ts` exists, it includes `createCsrfMiddleware()`; a cross-site POST is refused |
| 8 | Telegram and Resend from the app | The owner gets a Telegram message and an email; the Resend `error` field is checked |
| 9 | Beds24 webhook server route with the secret header | Receives the P0.2 webhooks and answers 200 quickly |
| 10 | Hand-written service worker (no `vite-plugin-pwa`) | A page visited once reloads in airplane mode on the owner's phone in the main browser. Also record: inside the Airbnb and Booking.com in-app browsers (iOS and Android where available), and in Safari after more than 7 days without a visit (start that test early; it does not block) |
| 11 | CI in GitHub Actions on every push | Typecheck, lint, unit tests and build are green |
| 12 | Cost and resources | Record memory and CPU of the service and Postgres at rest and during a cron run, and the month's projected Railway bill |
| 13 | External job monitor | The cron pings a Healthchecks.io check (or similar); stopping the cron produces a notification to the owner within 20 min (`jobs.monitor_grace_minutes`) |
| 14 | Backups | A Postgres backup is taken on a schedule and restored once into a scratch database |

Part 1 (checks 1, 2 and 9 in part) was done on 2026-12-07; see
[phase-0-results.md](research/phase-0-results.md#p04-part-1-app-skeleton-on-railway-2026-12-07). Part 2 (checks 2, 6
and 7, and check 5 up to creating the owner in production) was done the same day; see
[phase-0-results.md](research/phase-0-results.md#p04-part-2-admin-login-csrf-and-transactions-2026-12-07). Part 3
(check 3, scheduled jobs) too; see [phase-0-results.md](research/phase-0-results.md#p04-part-3-scheduled-jobs-2026-12-07).
Check 11 is written but has not run: `.github/workflows/ci.yml` (checks and build, database tests, end-to-end tests) waits
for a GitHub remote.

**P0.4 passes** when all fourteen checks pass (check 10 in the main browser; the in-app and 7-day
results are recorded).

### P0.5 ЕСТИ CSV proof (about half a day plus owner time; proposal)

Goal: prove the CSV format and learn how ЕСТИ identifies entries before the export is finished. ЕСТИ
is the only outside system the other tests do not touch.

| # | Step | Pass | If it fails |
|---|---|---|---|
| 1 | Ask ЕСТИ support for a test profile (O5) | Record the answer | Use real guests (step 2) |
| 2 | Register the first real December guests by uploading a hand-made CSV (the exact columns, UTF-8 Cyrillic, date-time columns `DD.MM.YYYY HH:MI`, `BirthDate` `DD.MM.YYYY`, `NEW` rows) instead of the web form | The portal accepts the file without errors | Record each error and fix the format; the web form stays the fallback |
| 3 | Look at the accepted entries in the portal | Record which id ЕСТИ shows for each entry and whether it is the `AccomodationRegisterUin` from the file | Decides how UPD and DEL rows are matched |
| 4 | If a real change happens (date change, cancellation), send it as an `UPD` or `DEL` row | Record whether ЕСТИ applies it to the original entry | Corrections stay manual in the portal (decision 73) |

**P0.5 passes** when step 2 passes. It does not block phase 1 work, but item 1.6 is finished against
its result.

### Phase 0 exit

All five tests pass, or each failure has an owner-approved change recorded in
[decisions.md](decisions.md). The spike becomes the phase 1 starting point only if its code is clean
enough; otherwise it is thrown away.

## Phase 1: check-in, ЕСТИ, door codes, link delivery (8–9 weeks)

Rules for each feature are in the [product spec](product-spec.md#3-what-v1-does), section 3.

| # | Work | Tests first | Days |
|---|---|---|---|
| 1.1 | Foundation: folders by business area, Postgres schema and migrations (Drizzle), field encryption (AES-GCM, key in a Railway variable, key id stored with each value), audit log, admin shell with Better Auth login and a session check on every admin route and server function, security headers and CSP on every page, CI deploy | Encryption round trip | 3.5 |
| 1.2 | Beds24 sync: token cache and refresh, webhook route (secret header, quick 200, dedupe on booking id + `modifiedTime` recorded only with a successful apply, 500 on failure), reconcile pull (interval from P0.2), room map 761494→A10 and 761495→A11 with 761531 as unassigned, status handling (`new` as booked, sub-status `noShow`) | Yes | 4.5 |
| 1.3 | Guest link on the property-branded domain (decision 79): random token stored as a hash, expiry after the stay, rate limit, `GUESTLINK` write-back with the stored info-item id from `links.cutover_on`, admin "resend" (reads the link back from Beds24) and "replace link", link held with a protected code | Token and expiry rules | 2.5 |
| 1.4 | Check-in form: whole party including children, ЕСТИ fields only (required fields per the four citizenship groups in one table: Bulgarian, EU/EEA/Swiss, OECD, other; date of issue required for the first three and stored encrypted, decision 83), Bulgarian and foreign rules, document optional under 18. **Lead-guest minimum and adding guests later** (decision 81): check-in is complete once the lead guest is confirmed ("Save guest") and the house rules are accepted; the others are added later through the link with their own arrival dates; the stay shows "guests missing" until all are entered. **Each guest saved on the server as it is added** (decision 92). House-rules acceptance with version and time (text from `checkin.house_rules`) is **required to submit** (decision 89). Privacy notice and confirmation, review screen, English and Bulgarian (Bulgarian when the browser language is `bg`, with a switch, decision 86) | Validation | 6 |
| 1.5 | MRZ: wire the live guided scanner of the `spikes/mrz-scan` spike (in git history) into the form (decision 77), pre-fill and confirm, date of issue worked out from the expiry for Bulgarian documents (typed otherwise), Cyrillic name suggestions the guest confirms, truncation and sex `<` prompts, alpha-3 to alpha-2 table, blocked-camera hint with copy link (decision 93), licences page; check-in page CSP (`connect-src 'self'` plus what the scanner needs) | Parsing, mapping and date-of-issue rules | 2.5 |
| 1.6 | ЕСТИ export: CSV writer (NEW rows first), batches, "mark submitted", correction rows (in the CSV once O5 or P0.5 confirms the matching; until then a "corrections due" list), per-apartment ЕСТИ settings and default night price, arrival-day reminder | Yes (incl. a guest added later gets a NEW row with their own arrival and departure dates; the 20:00 reminder covers a stay with guests missing) | 3 |
| 1.7 | Door codes: SwitchBot client (signing, `keyList` decryption, call counter), desired-code rules, start-time clamp, PIN reuse, reconciler every 5 min, confirmation, capped deletes and "revoke unverified", environment prefix, lockbox fallback, daily cleanup and battery check, "release access without check-in", **door code also sent in the platform chat** once check-in is complete and the code is confirmed (decision 94, the way P0.2 step 15 chose), **"new door code"** (decision 98), code recreated for an early check-in or late check-out override (decision 100) | Yes | 7 |
| 1.8 | Alerts: `Notifier` with Telegram and email, one open alert per subject, the alert kinds of [decision 70](decisions.md#changes-after-the-doc-review-2026-11-22) (incl. link not opened, check-in missing, code changed), no personal data in alerts, **the three "way in" kinds repeat** on Telegram every `alerts.repeat_minutes` (10–15) until the owner taps "acknowledge" (decision 84), and a held or revoke-unverified code that overlaps another stay repeats until resolved, job health (`last_success`) and the external monitor ping | Dedupe; repeat until acknowledged; no personal data | 2.5 |
| 1.9 | Admin: upcoming stays with four statuses and "needs attention", stay detail (enter or edit guests, did not arrive, left early, check-in/out time override for early check-in and late check-out on request (decision 100), release access with the ready message, resend, replace, new door code, revoke now, **"erase guest data now"** with the owner's erasure procedure (decision 101)), the register with the date of issue, alerts page with acknowledge, ЕСТИ export screen with corrections due, settings (access points and instructions, house rules, prices, cut-over date, retention, `contact.emergency_phone`, alert repeat), job health in the header | — | 6.5 |
| 1.10 | Guest pages: stay home by stage, **directions and entrance instructions from the first visit, before check-in** (decision 97), access page (network-first, "your code has changed" banner, "Code not working?" button with the night-contact phone saved on the phone (decision 80), "save this code" hint, entrance instructions from the access point), door code kept on the phone for offline use, **"we are confirming your apartment" wording for a Booking.com stay still unplaced** (decision 82), **WCAG 2.2 AA**: largest text size, screen reader, large high-contrast code digits (decision 99) | E2E | 3.5 |
| 1.11 | Purge job: deletes ID fields and `row_hash` after the retention setting (2 years from check-out, provisional, decision 88); **cancelled and no-show stays** after `retention.cancelled_grace_days` when nothing went to ЕСТИ (decision 102); guests entered but never completed (decision 92) | Yes | 1 |
| 1.12 | Playwright E2E of the guest path at 320, 768, 1024 and 1440 px, including a CSP check on the check-in page and automated WCAG 2.2 AA checks (decision 99) | — | 2 |

About 42 days before the 2026-12-07 decisions; the rows above now add up to about 45 days (44.5; 9–10 weeks with some slack). Phase 1 delivers nothing for stages 6–8 (stay, check-out, after the stay): until the guidebook ships, the `GUESTLINK` message carries directions and Wi-Fi and the platform chat covers the rest (decision 85). The **shadow week** is 7 calendar days that run
alongside 1.11 and 1.12; it needs live channel sync (O1).

**Test cases to write first** (minimum list):

| Area | Cases |
|---|---|
| Door-code timing | Normal booking (created at arrival − 48 h); check-in done earlier (created at check-in); late booking under 48 h; a create after the start time uses the next full minute; an early check-in or late check-out override recreates the code for the new window (decision 100); window from check-in time to check-out time in Europe/Sofia, including the March and October clock changes; code-unconfirmed alert at the later of arrival − `access.alert_hours` and first create + `access.late_alert_minutes` |
| Reconciler | Missing code is created; present code is confirmed; unwanted code is deleted at most 3 times, then "revoke unverified" with an alert (urgent if its window overlaps another stay on that door); codes without this environment's prefix are never touched; orphan cleanup at most once a day; a late-appearing code is not duplicated |
| Door code in chat | Sent once when check-in is complete and the code is confirmed, not before; a changed code is not re-sent automatically (the owner's ready message); "new door code" revokes the old PIN and sends the new one (decisions 94, 98) |
| Changes | Date change creates a new grant beside the held or revoking old one (the partial unique index allows it), reusing the PIN where allowed; a changed PIN of a shown code alerts the owner; room move A10↔A11 moves the code; stay on 761531 gets no code and an urgent alert; cancellation revokes, except a shown code of a near stay (`access.protect_hours`), which holds code and link and alerts instead |
| Beds24 sync | Duplicate webhook ignored; older `modifiedTime` does not overwrite newer data; a failed apply followed by a retry or pull with the same `modifiedTime` applies the change; a missed webhook is caught by the pull; request or inquiry becoming confirmed creates the link; `new` creates the link; cancellation revokes the link; sub-status `noShow` voids or deletes ЕСТИ rows |
| Guest link | Resend keeps the link; replace rotates it and updates the same info item; nothing is written before `links.cutover_on` |
| ЕСТИ export | NEW rows; UPD after a date change or data correction; DEL + NEW after a room move; DEL after cancellation or no-show; UPD and DEL left out of the CSV while `esti.corrections_in_csv` is off; semicolon delimiter, UTF-8 Cyrillic, `DD.MM.YYYY HH:MI` for date-time columns and `DD.MM.YYYY` for `BirthDate`; child without a document; Bulgarian and foreign guests; owner-entered guests of a released stay |
| Check-in validation | ЕГН is 10 digits (checksum is a warning only); Cyrillic names for Bulgarians; sex M or F only; alpha-2 country; document optional under 18; date of issue required for the Bulgarian, EU/EEA/Swiss and OECD groups; check-in complete with the lead guest only, others addable later; submit blocked until the house rules are accepted; each guest saved when added |
| Alerts | Link not opened and check-in missing fire at their times; for a stay whose link is written after that point, they fire `alerts.late_booking_delay_minutes` (60) after the link is written; the three "way in" kinds repeat every `alerts.repeat_minutes` until acknowledged, and an overlapping held or revoke-unverified code repeats until resolved; no alert holds a name, ID field, PIN or report text |
| Purge and erasure | Cancelled stay purged after the grace days only when nothing was submitted to ЕСТИ; "erase guest data now" keeps only what the ЕСТИ register duty requires and is logged |
| MRZ parsing | Bulgarian ID card (ЕГН in optional data; the ministry specimen's ЕГН 9508010133 fails its checksum, which is a warning only), Bulgarian passport (personal number), date of issue worked out from the expiry (two fitting dates around 29 February; documents with no rule typed), birth-date century, `D` → `DE`, sex `<`, possible name truncation |

**Phase 1 done when (go-live gate):**
1. **Shadow week (proposal).** The app runs on live bookings with `links.cutover_on` empty (no
   `GUESTLINK` written) and the `GUESTLINK` Auto Action off. Every Beds24 booking for the next 30
   days appears in the admin with the right apartment and status. Codes for stays within 48 h are
   created and confirmed. No alert is unexplained.
2. **Owner test stay.** A direct test booking goes through the whole path: link email, check-in
   (with the MRZ scan), a confirmed code that opens the door inside its window, CSV export.
   The test data is not uploaded to ЕСТИ.
3. **ЕСТИ format.** P0.5 showed that the portal accepts a file in the app's CSV format, and the
   app's export of the owner test stay matches it column for column. Manual entry stays ready as
   the fallback for the first real batch.
4. All test-first suites and the Playwright guest path are green in CI.
5. **Retention.** `retention.id_days` is set to 732 days (2 years from check-out, across a 29 February too), provisionally
   (decision 88). The accountant's answer (O7, now optional) or ЕСТИ's reply (O5) can still change it.
6. **Alerts reach the owner.** A test alert of each channel (Telegram, email) and of the external
   job monitor was triggered once and arrived.
7. **Booking.com link test.** A real Booking.com booking showed that the `GUESTLINK` message arrives
   and the link opens, with the branded domain on Booking.com's approved links (P0.2 step 16,
   decision 79).
8. **Processor contract.** „Ел енд Ди“ ООД holds the Railway project and has signed Railway's DPA
   (O22, decision 90); the privacy notice names Railway, Resend, Telegram, SwitchBot and Beds24.

Then the cut-over described in the [interim process](#interim-process-from-1-dec-2026-until-phase-1-is-live).

## Phase 2: guidebook (about 2 weeks)

| Work | Days |
|---|---|
| Block editor in the admin: text, steps with photo, short video, checklist, info card with copy button, link button (for example "Open in Maps"). Each block holds English and Bulgarian | 4 |
| Shared guides (building, entrance, area) and per-apartment notes; each guide visible before or after check-in; draft and published per guide; house rules shown from settings | 1 |
| Media: upload through the app to the Railway bucket (size limit set after P0.4 check 4), served through a guarded app route that answers byte-range requests with 206 for video; photo thumbnails with `sharp`; video posters uploaded by the owner or captured from a frame in the admin browser | 2 |
| Guest rendering in the welcome-book design: serif headings, warm paper tones, light theme, phone first | 2 |
| Offline: the service worker caches the app shell, guides and photos after check-in; videos load when played (range requests go to the network) | 1 |

The owner writes the guides and takes the photos and short videos (O17). That work can start any
time.

**Done when:** both apartments' guides are published in English and Bulgarian; a phone that opened
them once shows them in airplane mode; the guest pages meet the owner's performance targets
(LCP under 2.5 s, CLS under 0.1) on a mid-range phone; the directions and Wi-Fi are removed from the
`GUESTLINK` message text.

## Phase 3: problem reports and hardening (about 1.5 weeks)

| Work | Days |
|---|---|
| Problem reports: category, text, optional photo; an IndexedDB outbox that resends on the `online` event and at app start (Background Sync is not available on iOS); owner alert (category and link only); "resolved" in the admin | 3 |
| Rate limits on guest routes reviewed (security headers and CSP already shipped in phase 1) | 0.5 |
| Backups: the scheduled Railway Postgres backup and its first restore are proven in P0.4 check 14. Here: one more restore drill after real data exists. *Proposal:* a scheduled dump to the Railway bucket if the owner wants longer history. Ask Railway whether backups of an EU-region database stay in the EU (open question) | 1 |
| Accessibility: the WCAG 2.2 AA tests of the guest pages ship in phase 1 (decision 99). Here: a full pass of keyboard, reduced motion and contrast on the pages added in phases 2 and 3, and visual checks at 320, 768, 1024 and 1440 px | 1–2 |
| Error tracking (tool not chosen yet) with ID and MRZ data kept out of events | 0.5 |
| Review the alert list after the first real stays | 0.5 |

**Done when:** the [success criteria](product-spec.md#8-success-criteria) in the product spec start
counting.

**If time runs short**, cut in this order: video blocks, the photo on problem reports, image
thumbnails. MRZ scanning is not on the list: it is committed for v1 (decision 96).

## Owner actions

These do not depend on code. Actions marked *derived* follow from this plan rather than from the
owner's own list. Due dates marked *proposal* are suggestions.

| # | Action | Needed for | Note |
|---|---|---|---|
| O1 | Get Beds24 support to end the trial | Channel sync; possibly the API (P0.2); the shadow week | Ticket already open |
| O2 | Create the Beds24 API invite code (SETTINGS > MARKETPLACE > API): bookings read and write, bookings-personal read, properties read. First decide where the ЕСТИ average price comes from ([product spec question 8](product-spec.md#9-open-questions)): if from Beds24, add bookings-financial read | P0.2 | Valid 24 h, so create it when P0.2 starts. Scopes cannot be changed later; a wrong choice costs a new invite code and a token swap |
| O3 | *Derived:* set up the interim Beds24 Auto Action with arrival instructions and the lockbox code, (not a second one that asks for ЕСТИ fields: decision 91) | Interim process | Due 30 Nov (proposal) |
| O4 | Add the registration notice to each Airbnb listing's "additional rules" | Asking guests for ЕСТИ data, in the interim and in the app | Due 30 Nov (proposal). Airbnb may ask for evidence: keep the legal references (Tourism Act Art. 116 and the Minister of Tourism's order on the register content; Foreigners Act Art. 28(4)) |
| O5 | Email ЕСТИ support (esti.mn@tourism.government.bg): children; required fields for Bulgarian and EU citizens. (Fixed IP for RegiX: answered by МИДТ 2026-12-03, not required.) Also: Latin names for Bulgarians and diacritics; coding of Kosovo, EU laissez-passer and residence permits; whether an arrival-day upload is acceptable; whether a room move is `UPD` or `DEL` + `NEW`; whether `AccomodationRegisterUin` is chosen by the host and whether `UPD` and `DEL` rows are matched by it or by an id ЕСТИ assigns; whether the ЕСТИ entry also covers the 3-day МВР notice for foreigners (Foreigners Act Art. 28(3)); ask for an ЕСТИ test profile and for the Minister's order on the register content (Tourism Act Art. 116(1)). **Added 2026-12-07** (review section 4): what to enter as the date of issue when a document prints none; how to record sex `X`; umlauts (MÜLLER or MUELLER); what happens to corrections after a month's data locks; whether ЕСТИ's own record covers the provider's retention duty (decision 88); what the EU administrative identifier is in practice and where it goes | Phase 1 check-in rules and export; evidence for Airbnb | Outside waiting time, so send it now |
| O6 | ~~Check in the ЕСТИ portal whether the Vrbo registration numbers are the place ids ЕСТИ needs~~ Done 2026-11-24: A10 СФ-3РФ-1Ц9-А0, A11 СФ-3РШ-1Ц9-А0 (DIGIT 3, not the letter З Vrbo shows) | Phase 1 export | Can be done while entering the first guests by hand |
| O7 | *Optional:* ask the accountant how long guest ID data must be kept | Retention setting (go-live gate 5) | Retention is set provisionally to 2 years (decision 88); an answer can change it |
| O8 | Apply for RegiX (МЕУ application with the company's ЕИК, OID, client certificate) | Automatic ЕСТИ submission after v1 | Later |
| O9 | Fix the Vrbo A10 map pin | Listing accuracy | |
| O10 | Verify the bathrooms on Vrbo | Listing accuracy | |
| O11 | Confirm the cancellation policy | Beds24 and channel settings | |
| O12 | Remove the A10 7 Dec blackout in Beds24 once Airbnb is linked and the real booking has imported | Avoid a wrongly blocked night | |
| O13 | *Derived:* be at the door for P0.1 while both apartments are empty | P0.1 | Before 1 Dec |
| O14 | *Derived:* the P0.3 remaining checks: the owner's own Bulgarian ID card for the 8-of-10 count, and phones with the Airbnb and Booking.com apps for the in-app browser test | P0.3 | |
| O15 | *Derived:* accounts and domain: a Railway project (EU region), Resend, GitHub repository; a domain for guest links, the admin hostname and email sending (decision 78). **Choose a property-branded domain and add it to Booking.com's approved links** (Extranet → Messaging preferences → Security settings, decision 79) | P0.4; go-live gate 7 | Resend needs a verified domain |
| O16 | *Derived:* create the Telegram bot with @BotFather and send it a first message | P0.4 | The bot cannot message the owner first |
| O17 | *Derived:* write guide content, take photos and short videos | Phase 2 | Can start any time |
| O18 | *Derived:* find out how the building entrance is opened, and what the lockbox holds. Consider one lockbox per apartment, or keys that open only the entrance, since every fallback guest learns the code. **2026-12-07:** not known yet; either a code for the building's smart intercom (find out the brand, who manages it, and whether it can make per-guest codes through an API) or an entrance key in a lockbox | Access points (phase 1); interim message | Due 30 Nov (proposal) |
| O19 | *Derived:* change the lockbox code at cut-over and after any stay where the app showed it; update the setting and the interim Auto Action text | Lockbox safety | The admin lists it after such a stay |
| O20 | *Derived:* create the external job monitor (for example a free Healthchecks.io check) and keep a copy of the data encryption key `DATA_KEY_V1`, the admin password, the authenticator setup key and the recovery codes (all written by `pnpm owner:create` to a file under `.secrets/`) in a password manager, then delete the file | P0.4, phase 1 | Losing the key makes every stored ID unreadable |
| O21 | *Derived, optional:* confirm with SwitchBot that this use counts as personal | SwitchBot door codes | The terms forbid commercial use; a cut-off API would disable every guest code |
| O22 | *Derived (decision 90):* check in the Railway dashboard which workspace owns the project (KODES or „Ел енд Ди“ ООД). If it is not „Ел енд Ди“, move the project to a workspace it holds. „Ел енд Ди“ signs Railway's DPA. The Beds24, Resend and Telegram accounts are also held by „Ел енд Ди“ | Go-live gate 8 | Before real guest data is stored |
| O23 | *Derived (decision 91):* switch off any Beds24 Auto Action that asks guests for ID data 72 h before arrival | Interim process | Now |
| O24 | *Derived (decision 87):* set the same-day booking cut-off in Beds24 for all channels (*proposal:* 12:00 Sofia time) | Link delivery; interim message | Before the first same-day booking |

## Open questions

Uncertain outside facts, and which step answers them. The product spec keeps the full list in
[section 9](product-spec.md#9-open-questions).

| Area | Question | Answered by |
|---|---|---|
| ЕСТИ | How are children registered (own row, which fields, no document)? | O5 |
| ЕСТИ | Which fields are legally required for Bulgarian and EU citizens? The law lists counts and dates; the upload format asks for more | O5 |
| ЕСТИ | Are the Vrbo registration numbers the ЕСТИ place ids? | O6 |
| ЕСТИ | Are Latin names for Bulgarians, or diacritics for foreigners, accepted? How are Kosovo, EU laissez-passer and residence permits coded? | O5 |
| ЕСТИ | Is an arrival-day upload acceptable when the law says "immediately"? | O5 |
| ЕСТИ | Is a room move `UPD` or `DEL` + `NEW`? How are `UPD` and `DEL` rows matched to the original entry? | O5, P0.5 |
| ЕСТИ | Does the ЕСТИ entry also satisfy the 3-day МВР notice for foreigners (Foreigners Act Art. 28(3))? | O5 |
| ЕСТИ | What does the Minister's order on the register content require (the evidence for Airbnb)? | O5 |
| ЕСТИ | What to enter as the date of issue when a document prints none; how to record sex `X`; umlauts; corrections after the month lock; the EU administrative identifier | O5 |
| ЕСТИ | When to upload: on the guest's arrival, at check-in or by the evening (decision 27; still open) | O5 |
| ЕСТИ | ~~Does RegiX need a fixed IP address?~~ No (МИДТ, 2026-12-03) | Answered |
| ЕСТИ | Average night price: from settings or the Beds24 price? | Owner, before O2 |
| Retention | Provisional 2 years from check-out (decision 88). Does ЕСТИ's own record cover the duty? Does the accountant say otherwise? | O5, O7 (optional) |
| Beds24 | Does the API work during the trial? Do info-item writes need bookings-personal write? | P0.2 steps 1, 8 |
| Beds24 | Real webhook body (personal fields), retry timing, credit costs, header names | P0.2 steps 5–7 |
| Beds24 | Does `modifiedFrom` return cancelled and past bookings? In which time zone? | P0.2 step 4 |
| Beds24 | Does a date change keep the booking id on every channel? Does a Booking.com change re-run room assignment? | P0.2 step 6, then the first real changes per channel |
| Beds24 | Does status `new` mean booked? Which status do real channel imports carry? | P0.2 steps 3 and 14 |
| Beds24 | Is 761531 set to "first available"? Does a booking held there block A10 and A11 on Airbnb and Vrbo? | P0.2 step 11, Beds24 support |
| Beds24 | Do our own info-item writes fire a webhook? | P0.2 step 9 |
| Beds24 | What does an Auto Action do when switched on for bookings that already meet its conditions? | P0.2 step 13 |
| Beds24 | Longest info-item text; are info codes case-sensitive? | P0.2 step 8 |
| Beds24 | Door code in the chat: the message API, or an info item plus an Auto Action (decision 94)? | P0.2 step 15 |
| Beds24 | Does the link message reach Vrbo guests? Vrbo messaging may not be enabled right after booking | First Vrbo booking |
| Booking.com | Does a `GUESTLINK` message with a link on the branded domain arrive and open once the domain is on the approved links (decision 79)? | P0.2 step 16, first real booking |
| SwitchBot | Does `keyList` show time-limited codes reliably, and how fast? Does every listed code open the door? | P0.1 steps 3–4 |
| SwitchBot | What does an offline hub look like in the API, and are commands queued? | P0.1 steps 9–10 |
| SwitchBot | Do create and delete result webhooks arrive in the EU region? | P0.1 step 11 |
| SwitchBot | Do expired codes disappear by themselves? Does deleting in the SwitchBot app work when `deleteKey` does not? | P0.1 steps 5–6 |
| SwitchBot | Is a start time in the past accepted? Can a second code reuse a listed PIN? | P0.1 steps 13–14 |
| SwitchBot | Maximum codes per keypad (a search snippet said 100) | P0.1 step 16; alert at 80% |
| SwitchBot | A valid token suddenly returned `Unauthorized` for some users (open issue since 2026-10-13) | Watch; the sync-failing alert covers it |
| MRZ | ~~Accuracy and speed on a real phone with real documents; which crop method~~ Worked on the owner's iPhone 2026-12-07; no crop frame exists any more. The formal 8-of-10 count is still to record | P0.3 check 2 |
| MRZ | Camera inside the Airbnb and Booking.com app browsers (the hint of decision 93 covers a block); CSP needs of the scanner | P0.3 check 1; item 1.5 |
| MRZ | MRZ layout of Bulgarian passports issued after 2024; format of 2024 ID card numbers | P0.3 if such a document is available; otherwise accept any check-digit-valid number |
| Offline | Does a saved page work offline in the in-app browsers, and in Safari after 7 days without a visit? | P0.4 check 10 |
| ~~Cloudflare~~ | ~~Is Independent MFA on the free Zero Trust plan, and does it work with One-time PIN?~~ No longer relevant: Better Auth on Railway (decision 78) | Answered |
| Railway | Do backups of an EU-region Postgres stay in the EU? Is the project in a workspace held by „Ел енд Ди“? | Railway support; O22 |
| Platforms | What do Booking.com and Vrbo allow hosts to ask? (v1 applies Airbnb's rules everywhere) | Later research |
| Property | How is the building entrance opened? | O18 |
