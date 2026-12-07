# Decision log

**apt-manager v1.** Each decision has a number and a reason. They are cited as "decision 12", not
"D12", to avoid confusion with the Cloudflare D1 database. All are dated 2026-11-22 unless marked
*carried over*, which means the decision was taken on 2026-11-21 for the archived SaaS plan and
still holds. A later entry overrides an earlier one. A changed decision gets a new number; the old
row stays and is marked as replaced.

Related: [product spec](product-spec.md) (what v1 does) · [roadmap](roadmap.md) (order, proof tests,
owner actions) · [research notes](research/).

Some decisions still have to be proven by a phase 0 test. They say so ("verify in P0.x"), and the
[roadmap](roadmap.md#phase-0-proof-tests-about-810-days) gives the pass criteria and the fallback.

## Scope and product

| # | Decision | Reason |
|---|---|---|
| 1 | **Rescope (2026-11-22):** apt-manager is a personal guest app for the owner's two apartments, Elegance Expo A10 and A11 (Sofia, жк Дружба 2, бл. 647). The SaaS plan of 2026-11-21 is archived in [archive/saas-plan-2026-11-21/](archive/saas-plan-2026-11-21/) and is no longer binding | Owner's choice. Beds24 already covers bookings, prices, channels and guest messages, so a personal app reaches real guests sooner. SaaS may come later |
| 2 | Light seams only: interfaces at the external seams (`BookingSource` for Beds24, `AccessProvider` for SwitchBot with lockbox and instructions as non-API methods, `RegistrationChannel` for ЕСТИ CSV now and RegiX later, `Notifier` for email and Telegram, `MediaStore` for R2). No organization ids, roles or plans | Keeps a path to SaaS and to swapping a vendor without paying for it now |
| 3 | Beds24 is the hub: bookings, prices, channel sync, guest messages (Auto Actions), dashboard, basic housekeeping. The app reads bookings and writes back only the guest link | Already set up; avoids building a second PMS |
| 4 | The owner is the only admin user | Personal app |
| 5 | v1 scope is eight items: guest link, online check-in, ЕСТИ export, SwitchBot door codes, guidebook, problem reports, admin, owner alerts. Details in the [product spec](product-spec.md#3-what-v1-does) | Owner's choice |
| 6 | Not in v1: booking, price or channel management; guest messaging; organizations, roles, plans, billing; guest payments and upsells; ratings, surveys, review gating; staff or cleaner codes; any PMS but Beds24; any country but Bulgaria; native apps | Beds24 does the first two. Surveys are not allowed (decision 11). The rest is SaaS work or not needed for two apartments |

## Booking-platform rules

Airbnb's policy for reservations booked on or after 20 Nov 2026 (help article 4169) drives these.

| # | Decision | Reason |
|---|---|---|
| 7 | Apply Airbnb's rules to **every** channel | Booking.com's and Vrbo's rules are not checked yet, so the strictest rules are the safe default |
| 8 | Ask guests only for data ЕСТИ requires. No email, no phone | Hosts may request personal data only where the law requires it. ЕСТИ registration is Bulgarian law (Tourism Act Art. 116); email and phone are not |
| 9 | State in each Airbnb listing's "additional rules" that registration is required by Bulgarian law | Airbnb requires this disclosure and may ask for evidence |
| 10 | The owner has a "release access without check-in" button; every use is logged | Registration elsewhere may be a condition of entry only for a legal requirement, and guests must be offered another way in on request |
| 11 | No surveys, ratings, review requests or review gating in the app. Replaces the owner's earlier wish for review gating (archived) | Airbnb forbids surveys and review requests on a separate website |
| 12 | The guidebook and problem reports are offered as optional help | Optional apps that help during the stay are allowed |

## Bookings from Beds24

| # | Decision | Reason |
|---|---|---|
| 13 | Read bookings from the Beds24 API V2: the V2 booking webhook (`twoWithPersonalData`) plus a periodic reconcile pull. No calendar (iCal) feeds | Beds24 recommends webhooks over polling and allows 100 credits per 5 minutes. Webhook delivery is not guaranteed, so the pull catches misses. The pull also keeps the refresh token alive (it dies after 30 days unused) |
| 14 | The webhook carries a long random secret in a custom header, which the app checks. The app answers 200 quickly and ignores duplicates by booking id and `modifiedTime` | Beds24 documents no signature for webhooks |
| 15 | Connect with an invite code, then the refresh-token flow; cache the 24-hour access token. Scopes: bookings read and write, bookings-personal read, properties read. These scopes assume the ЕСТИ average night price comes from settings; if the owner chooses the Beds24 price instead ([product spec question 8](product-spec.md#9-open-questions)), add bookings-financial read | Long-life tokens are read-only and cannot write info items. Scopes cannot be changed after the invite code is created, so a wrong choice costs a new invite code and a token swap |
| 16 | Room map: 761494 = A10, 761495 = A11. Virtual room 761531 (Booking.com) means **unassigned**: the owner is alerted, and no door code or apartment-specific content is given until a real room is set | Booking.com sells one room type with quantity 2. Beds24 places bookings into the first free real room, but a multi-night booking that would need a room change stays on 761531 |
| 17 | Everything apartment-specific (door code, apartment notes, ЕСТИ room) follows the booking's **current** real room. A room move reissues the code on the new door | A moved booking keeps its id; only `roomId` changes |
| 18 | After a manual room move of a platform booking, the owner sets "Allow Channel Modifications" to "All except room changes" (`allowChannelUpdate = allExceptRoomChange`) | Stops a later channel update from moving the room back |
| 19 | Links are created only for `confirmed` bookings. A cancellation revokes the link and the code, subject to decision 43. *The link rule is partly replaced by decision 64 (`new` counts as booked); the held link by decision 67* | Requests and inquiries may never become stays. Status is read from the webhook body or the API, never from older hints |

## Guest link

| # | Decision | Reason |
|---|---|---|
| 20 | One secret link per booking. No shared link per apartment. *Carried over* (P8) | A fixed link plus publicly visible booked dates would let a stranger claim a stay and get its code |
| 21 | The token is long and random (*assumption:* at least 128 bits); only its hash is stored; requests are rate-limited; the link expires after the stay (grace period is a setting) | The link is the guest's only key; there are no guest accounts |
| 22 | Delivery: the app writes info item `GUESTLINK` through `POST /bookings` and keeps the returned info-item id for updates. A Beds24 Auto Action gated on "Any Booking Info Code = `GUESTLINK`" sends `[BOOKINGINFOCODETEXT:GUESTLINK]` (Plain text and HTML boxes) in the platform chat. Verify in P0.2 | No messaging code in the app. The message goes out only once the link exists. Beds24 channel messaging covers Airbnb, Booking.com and Vrbo |
| 23 | Once submitted, ID data is never shown again through the guest link. *Carried over* | A leaked link must not leak ID data |

## Check-in and ЕСТИ

| # | Decision | Reason |
|---|---|---|
| 24 | The lead guest enters every guest, children included. Fields: names, date of birth, sex, citizenship, document type, number and issuing country, and the ЕГН for Bulgarians. The document is optional under 18 | These are the ЕСТИ fields. The ЕСТИ CSV description lists names as required for everyone, which is stricter than the RegiX description; the stricter rule is the safe default until ЕСТИ support answers |
| 25 | Bulgarians: names in Cyrillic, with the father's name as ЕСТИ `MiddleName`. Foreigners: Latin names as printed, `MiddleName` empty. Sex is M or F only. Issuing country is exported as ISO alpha-2. Citizenship is kept in the app to apply the Bulgarian and EU rules | ЕСТИ template and CSV rules. The CSV has no citizenship column and no X value for sex |
| 26 | House-rules acceptance is recorded with the rules version and the time *Acceptance now blocks submitting: decision 89.* | Evidence of what the guest accepted |
| 27 | ЕСТИ through a CSV export now: one click, semicolon-delimited UTF-8, dates as `DD.MM.YYYY HH:MI`, `NEW`/`UPD`/`DEL` rows. The owner uploads it in the ЕСТИ portal and marks the batch submitted. Changes and cancellations produce correction rows. The file is not stored | The CSV upload needs only an ЕСТИ profile |
| 28 | Automatic submission through RegiX comes later, behind the same `RegistrationChannel` seam | RegiX needs an application to МЕУ with the company's ЕИК, an OID, a client certificate and possibly a fixed IP address. Update 2026-12-03 (МИДТ): one OID and certificate per apartment; no fixed IP needed |
| 29 | ID fields and door codes are encrypted by the app on top of Cloudflare's encryption at rest. ID fields are purged automatically after the legal retention period, which is a setting until the accountant answers *Encryption at rest is Railway's now (decision 78); retention is decision 88.* | Cloudflare encrypts D1 and R2 with keys it manages; ID data needs more protection. Keep data no longer than the law requires |
| 30 | An audit log records viewing or exporting ID data, releasing access, replacing a link and changing access settings. *Carried over* | Accountability for the most sensitive actions |

## MRZ scanning

| # | Decision | Reason |
|---|---|---|
| 31 | MRZ scanning **is in v1**, time-boxed to about 4 days (the P0.3 test page plus wiring it into check-in). If it is not reliable by then, v1 ships typed-only and scanning improves later. Replaces the archived "optional, 3 days" (P19) *The time box is dropped by decision 96.* | Scanning saves typing and errors, but the typed form must work for everyone anyway: driving licences have no MRZ, and some in-app browsers may block the camera |
| 32 | On the phone only: the photo never leaves the phone and is never stored. Only the parsed, confirmed ЕСТИ fields are saved (no raw MRZ, no image, no expiry date). The check-in page allows network calls only to its own server | Privacy. The whole pipeline can run on the device |
| 33 | Stack: tesseract.js 7.0.0, the Doubango `mrz.traineddata` (fast model) and the `mrz` 5.0.2 parser, self-hosted under `/ocr/` and loaded only when the guest taps "Scan document" (about 2.8 MB gzip the first time) | The Doubango model was trained on real images, and both models read the cropped specimens with no errors. No maintained, permissively licensed web MRZ scanner exists (one has an unclear licence, others are AGPL) |
| 34 | Capture with `<input type=file accept=image/* capture=environment>` first; a live camera scanner later *Replaced by decisions 77 and 93.* | Native autofocus and a full-resolution still; works on iOS Safari 10+ and Chrome Android 25+ |
| 35 | A read counts only when every check digit is valid. The guest confirms every pre-filled field. The app warns when a name may be truncated and asks for sex when the MRZ shows `<` | MRZ names have no check digit, may be cut off and lose diacritics. Some EU ID cards leave sex empty |

## Door access

| # | Decision | Reason |
|---|---|---|
| 36 | SwitchBot Open API directly: each apartment door has a SwitchBot Lock, Keypad and Hub | Owner's judgment: personal use is within SwitchBot's API terms (the terms forbid commercial use; research suggests asking SwitchBot). Seam does not support SwitchBot |
| 37 | The guest gets a code only; no remote-unlock button. *Carried over* (P9) | Works without mobile data once known |
| 38 | One unique PIN per stay, type `timeLimit`, valid from check-in time to check-out time. Created 48 h before arrival, or when check-in completes if that is earlier | A time-limited code expires by itself, even if deleting it fails |
| 39 | A code counts as confirmed only when it appears in the keypad's key list. A reconciler every few minutes compares the codes that should exist with what each keypad reports and fixes the difference. SwitchBot webhooks are not relied on. Verify in P0.1 | `createKey` is asynchronous; result webhooks may never arrive (reports from the EU); `deleteKey` can report success without deleting |
| 40 | Codes made by the app are named after the stay, with a fixed prefix. The reconciler never touches any other code | The owner's own codes (for example for cleaners) stay safe |
| 41 | A SwitchBot code is shown as soon as check-in is complete and the code is confirmed; there is no arrival-day gate. The lockbox code is shown only from the arrival day | A time-limited code cannot be used early, and showing it early lets the phone keep it offline. A static code works at any time |
| 42 | If a code is unconfirmed 24 h before arrival, the owner is alerted. If it is still unconfirmed on the arrival day, the guest sees the lockbox code and the owner is alerted again | A code failure must never leave a guest outside |
| 43 | A code already shown for a stay that is near is never revoked automatically; the owner is alerted and decides. Otherwise cancellations and date changes from Beds24 update or revoke codes. Deleting is best effort; the end time is the guarantee. *The last sentence is replaced by decision 66* | A wrong cancellation or a sync error must not lock out a guest at the door |
| 44 | Doors are modelled as access points with one method each: `provider_code`, `static_code` or `instructions` | How the building entrance is opened is not known yet; the model works for any answer |
| 45 | No staff or cleaner codes in the app | Not needed; the owner makes them in the SwitchBot app, and decision 40 protects them |

## Guidebook

| # | Decision | Reason |
|---|---|---|
| 46 | English and Bulgarian. Block editor with text, steps with photo, short video, checklist, info card with copy button and link button. Shared guides (building, entrance, area) plus per-apartment notes; each guide visible before or after check-in | Owner's choice |
| 47 | Offline through a hand-written service worker (or `workbox-build` injectManifest after the build), not `vite-plugin-pwa`. Offline writes go to an IndexedDB outbox that resends when the phone is online again | `vite-plugin-pwa` production builds do not run with `tanstackStart()` (open issue). Background Sync is not available on iOS |
| 48 | Design: a printed welcome book, with serif headings, warm paper tones and a light theme only | Owner's choice |
| 49 | Photos and videos in R2 (EU), uploaded through the Worker (files under 100 MB) and served through a guarded Worker route. Thumbnails come from the Images binding. No presigned URLs unless larger files are needed. *Refined by decision 74 (video ranges and posters)* *The R2 and Images parts are replaced by decision 78.* | Avoids an extra R2 API token and CORS setup. The free allowances cover this scale |

## Problem reports and alerts

| # | Decision | Reason |
|---|---|---|
| 50 | Guests can report a problem at any time during the stay: category, text, optional photo. The owner is alerted and marks it resolved | Owner's choice; allowed under decision 12 |
| 51 | Urgent alerts (code failures, hub offline, problem reports, changes to a near stay, and *assumption:* a Booking.com stay still unassigned within 48 h of arrival) go to Telegram and email. Everything else goes by email only (Resend). *Replaced by decision 70* | Telegram reaches the phone at once and needs only a bot token and a chat id. Resend's free plan is enough; it returns errors instead of throwing, so the app checks them |

## Admin

| # | Decision | Reason |
|---|---|---|
| 52 | Admin login: Cloudflare Access on a dedicated admin hostname, with One-time PIN or a Google/GitHub login, plus Independent MFA (passkey first, authenticator app as backup). On top, a `jose` check of the `Cf-Access-Jwt-Assertion` token in a middleware on **every** admin server function and route. Verify in P0.4. Fallbacks in order: a Google/GitHub login whose account enforces 2FA; Better Auth with passkey and authenticator app *Replaced by decision 78.* | No passwords, sessions or auth tables to maintain. Server functions live under `/_serverFn/`, not under the admin path, so Access alone does not protect admin data. `ctx.access` is not available to a Worker with static assets. The first fallback depends on the IdP account keeping 2FA on, which the app cannot check; the owner keeps it on |

## Technology

| # | Decision | Reason |
|---|---|---|
| 53 | One TanStack Start (TypeScript) app on Cloudflare Workers serves guest pages, the admin, the cron jobs and the Beds24 webhook. `src/server.ts` exports `fetch` and `scheduled` *Replaced by decision 78.* | One deployable for a one-person app |
| 54 | Workers Paid plan ($5 a month). Confirm with the P0.4 CPU measurements *Replaced by decision 78.* | The free plan's 10 ms CPU and 50 subrequests per request or cron run (D1 calls included) are tight for server rendering plus the reconcile jobs |
| 55 | D1 created with `--jurisdiction=eu`, R2 bucket created with `--jurisdiction eu`, R2 binding with `jurisdiction: "eu"` *Replaced by decision 78.* | Both choices are permanent at creation. Guest data stays in the EU |
| 56 | Write with `db.batch()` and ids generated up front; never `db.transaction()`. Split multi-row inserts to stay under 100 bound parameters *Replaced by decision 78.* | D1 has no interactive transactions, and Drizzle's transaction fails on D1. `batch()` rolls back fully on failure |
| 57 | Drizzle pinned to an exact version; choose stable 0.x or the v1 release candidate on purpose during P0.4. Migrations: `drizzle-kit generate`, then `wrangler d1 migrations apply --remote` *Replaced by decision 78.* | Drizzle v1 is still a release candidate with breaking changes to migrations and D1 integer handling |
| 58 | Code is organised in folders by business area. Zod validates every boundary. The owner's style rules apply: immutability, small focused files, no `console.log`, explicit error handling | Easy to navigate. The seams in decision 2 are the only interfaces |
| 59 | Pragmatic TDD: tests first for door-code timing and the reconciler, Beds24 sync and room allocation, ЕСТИ export, check-in validation and MRZ parsing. Playwright E2E for the guest path. CI on every push | These are the parts where a bug locks a guest out or breaks the law. Full coverage of simple screens is not worth the time |
| 60 | Secrets: locally in the gitignored `.secrets/` folder (and `.dev.vars`), in production as Worker secrets. Never in the repository or the docs | Security; the SwitchBot token and secret are already in `.secrets/` |
| 61 | Cron triggers in the same Worker: every 5 minutes for the door-code reconciler; every 15 minutes for the Beds24 reconcile pull (*assumption*, tuned once P0.2 has measured credit costs); once a day for the purge *Replaced by decision 78.* | The webhook does most of the sync work, Beds24 credits are limited, and SwitchBot allows 10,000 calls a day |

## Process

| # | Decision | Reason |
|---|---|---|
| 62 | Order: phase 0 proof tests, then phase 1 (check-in, ЕСТИ, door codes, link delivery), phase 2 (guidebook), phase 3 (problem reports and hardening) | Test the riskiest outside systems first. Legal duty and getting in come before comfort |
| 63 | Until the app is live: a Beds24 Auto Action sends the lockbox code, and the owner enters guests in ЕСТИ by hand | Bookings start on 1 Dec 2026, before the app is ready |

## Changes after the doc review (2026-11-22)

A review of the planning docs found contradictions and gaps. These decisions settle them. None
changes an owner decision from the brief; questions that would are listed in the product spec's
[open questions](product-spec.md#9-open-questions) (8, 27, 28) and below.

| # | Decision | Reason |
|---|---|---|
| 64 | Beds24 status `new` counts as booked: the stay is confirmed and gets a link. The `GUESTLINK` Auto Action matches Confirmed and New. Holds until P0.2 shows what `new` means. Partly replaces decision 19 | Beds24's unconfirmed channel states are `request` and `inquiry`, and Booking.com imports only confirmed bookings. A missing link means no check-in and no code, so the rule fails open |
| 65 | A webhook or pull records `(booking id, modifiedTime)` in `beds24_event` only in the same `db.batch()` as a successful apply. A failed apply records nothing and the webhook answers 500. Refines decision 14 | Otherwise one failed apply would block every retry of that change, and the stay would keep wrong dates and a wrong code window |
| 66 | Revoking a code: `deleteKey` is tried at most `access.delete_attempts` (3) times with back-off. A code still listed after that is "revoke unverified": the owner is alerted to delete it in the SwitchBot app, urgently if its window overlaps another stay on that door. Expired and orphan app codes get one delete a day. Replaces the last sentence of decision 43 | Research shows deletes often report success and fail. The end time limits exposure but does not protect a later guest whose stay falls inside the old window. Unlimited retries would use up the 10,000 calls a day |
| 67 | When a shown code must change (date change or room move), the new grant reuses the PIN where the keypad allows it. If the PIN changes, the owner gets an alert with a ready chat message, and the access page (network-first) shows "your code has changed". A protected code is held together with the guest link: a cancelled near stay keeps both until the owner clicks "Revoke now" | The guest's offline copy would otherwise hold a dead PIN, and Beds24 will not send a second message (Auto Actions fire once). Revoking the link at once would defeat decision 43 |
| 68 | The access page has a "Code not working?" button from the arrival day, inside the code window. It shows the lockbox code and instructions, sends an urgent alert and is logged. Ships in phase 1 | A code listed in the key list is not proof the keypad accepts it (research), and problem reports arrive only in phase 3 |
| 69 | A Booking.com booking left in virtual room 761531 alerts the owner urgently at once, whatever the arrival date. *Assumption:* v1 does not support a stay split over A10 and A11; the owner places the booking in one apartment (moving another booking if needed) or handles the stay by hand | Beds24 leaves a booking there only when it does not fit one room for the whole stay, so placing it can take work, and the free nights may still be open on other channels |
| 70 | Alerts. Urgent (Telegram and email): code unconfirmed or failed, "Code not working?" pressed, a revoke-unverified code overlapping another stay, SwitchBot hub or keypad offline, problem reports, changes to a near stay whose code was shown, a Booking.com stay left unassigned, check-in still missing about 3 h before check-in time on the arrival day, and guest link write-back failing within 72 h of arrival. Everything else by email (Resend), including link not opened 48 h before arrival, check-in missing 24 h before arrival, a changed PIN, the 20:00 ЕСТИ reminder and low batteries. Alerts carry no personal data. An external monitor (for example Healthchecks.io) watches the scheduled jobs. Replaces decision 51 | A guest who never checks in gets no code and no fallback, so the owner must know before arrival. Telegram and Resend are outside the EU. Alerts run in the same cron as the work they watch |
| 71 | House rules are a bilingual text in settings (`checkin.house_rules`) with a version that goes up on each save; check-in records that version. Entrance and other access instructions are text on the access point. The guidebook does not hold them, and guides have no revision snapshots | Check-in ships in phase 1 and the guidebook in phase 2. One editor needs no snapshots |
| 72 | "Resend link" shows the current link, read back from the Beds24 `GUESTLINK` info item; it does not change it. "Replace link" rotates the token and updates the same info item | A guest who only lost the message keeps the saved page and the offline code. The app keeps only the token's hash |
| 73 | ЕСТИ corrections: a room move after export is DEL for the old place plus NEW for the new one (assumption until ЕСТИ answers). A no-show gives DEL rows. UPD and DEL rows go into the CSV only once ЕСТИ has confirmed how it matches them (O5 or P0.5, setting `esti.corrections_in_csv`); until then the admin lists them as "correction due" and the owner makes them in the portal. Decision 27 still holds: corrections are always produced | Rows are kept per place with a stable register id. How ЕСТИ matches corrections is unknown, and night counts feed the tourist tax |
| 74 | Guide videos are served with byte ranges (206) through the media route, and the service worker passes range requests to the network. Video posters are images the owner uploads or a frame captured in the admin browser. The Images binding is used for photos only. Refines decision 49 *The Images part is replaced by decision 78.* | iOS Safari needs range replies to play and seek video. The Images binding takes images up to 20 MB, not video |
| 75 | Environments: local (fakes) and production only, no staging. Import rules: other code imports a module only through its `index.ts`, and there are no cycles. `RegistrationChannel` returns only a file until RegiX work starts. The SwitchBot code prefix is set per environment, and orphan cleanup runs only in production | Staging would run the same fakes as local. Light seams only. A second environment with real SwitchBot access would delete the other environment's codes |
| 76 | The check-in page shows a privacy notice (controller, purpose and legal basis, recipients, retention, rights, contact), and the lead guest confirms the other guests were told. Security headers and the CSP ship in phase 1. Setting `retention.id_days` is a go-live condition | GDPR. The promise that scan images never leave the phone relies on the CSP, and phase 1 already collects ID data |

## Changes after the MRZ spike (2026-12-07)

The owner's choice after testing the live scanner on a real phone.

| # | Decision | Reason |
|---|---|---|
| 77 | **The scanner reads only the code lines**: the back of an ID card, or the passport photo page. Nothing printed is read. Bulgarians' Cyrillic names are suggested from the Latin names, and the guest checks them. **The date of issue is worked out from the MRZ expiry date** using the law's validity years by the holder's age, to the same calendar day. It is used only for documents whose rules are listed (Bulgarian ID cards and passports held by Bulgarian citizens; [research](research/bg-document-validity.md)) and only when the check digits pass. One date fitting the rules is pre-filled for the guest to confirm. When two dates fit (around 29 February), the guest picks one. Otherwise, the guest types it: foreign documents, an ID card expiring on 02.08.2031, and anything no rule fits. The expiry date is used on the phone and not stored (decision 32). Refines decisions 25 and 35. The last spike version that reads the front is commit `31f8168` | Reading the front needed a second capture and two more OCR models. On the phone it was slow and misread names, and no check digit protects printed text. The MRZ expiry is check-digit protected, and Bulgarian law ties it to the date of issue. Turning Latin back into Cyrillic is ambiguous (A can be А or Ъ, Y can be Й or Ь), so the guest must confirm the names. Very rare documents (12-month documents for people whose fingerprints cannot be taken) get a wrong pre-filled date. Listing them would make every document in its last year ambiguous |

## Hosting change (2026-12-07)

| # | Decision | Reason |
|---|---|---|
| 78 | **Hosting moves to Railway**, in the EU region: one TanStack Start app built for Node and run as an always-on service, Railway Postgres, a Railway bucket for photos and videos, and Railway cron for the scheduled jobs. **Admin login:** Better Auth inside the app, with one owner account, passkey first and an authenticator app as backup, and sign-up closed. Every admin server function and route checks the session. Thumbnails are made with `sharp`. Replaces decisions 52–57 and 61, and the R2 and Images parts of decisions 49 and 74; decision 60's production secrets become Railway variables. The architecture doc is rewritten during P0.4 | The owner runs most apps on Railway, so there is one platform to operate. Workers' edge network and Cloudflare for SaaS served the archived multi-host plan. Postgres has real transactions, so the D1 batch workaround goes. Payload CMS was considered for the admin and not chosen. The admin is mostly workflows (stays, check-in, ЕСТИ export, codes), not content. Stable Payload needs Next.js, and 4.0 was still in beta. It has no built-in second factor, and its generated APIs would need locking down for ID data |

## Guest journey review (2026-12-07)

The owner went through the [guest journey review](research/guest-journey-review.md) on 2026-12-07. Its decision numbers
(G1–G26) are given in each reason. Still open: how the building entrance opens (G1, O18) and when to upload to
ЕСТИ (G19, waits for O5).

| # | Decision | Reason |
|---|---|---|
| 79 | **Guest links use a property-branded domain** (the name is part of O15). The owner adds it to Booking.com's approved links (Extranet → Messaging preferences → Security settings). A test with a real Booking.com booking, showing the link arrives and opens, is a go-live condition for phase 1 | Booking.com blocks links in host messages from domains not on that list (channel-manager help pages; not confirmed on a Booking.com page). A branded address also tells a first-time guest that a page asking for ID data is genuine. G2 |
| 80 | **Night contact:** a phone number (setting `contact.emergency_phone`) shows only on the "Code not working?" screen. It is saved on the phone with the access page, so it shows without a connection; revealing the lockbox code still needs one. Refines decision 68 | A guest at a failing door at night needs a person, and "Code not working?" needs mobile data. Showing the number only there keeps calls to real lockouts. G3 |
| 81 | **The door code needs only the lead guest's own details.** Check-in counts as complete once the lead guest has submitted their own details (and accepted the house rules, decision 89). The other guests can be added later through the link, each with their own arrival date. Until everyone booked is entered, the stay shows "guests missing" and is included in the 20:00 ЕСТИ reminder. Guests cannot release access themselves; a guest who will not check in online at all still goes through the owner's release access. Refines decisions 24, 38 and 41 | A missing companion's document must not keep the whole party outside, and guests who arrive later must be registrable with their own dates. Requiring at least the lead guest keeps registration as the condition the law supports. G4 |
| 82 | **A Booking.com stay still without an apartment** shows "we are confirming your apartment; the host will message you" (before and on the arrival day), with no code and no lockbox code; the owner gets the urgent alert of decision 69 | "Code being prepared" would mislead the guest, and the lockbox may not hold keys for both apartments (O18). G5 |
| 83 | **The document date of issue is stored** in the guest's encrypted ID fields, purged with them, and shown in the admin register. The citizenship groups become four: Bulgarian, EU/EEA/Swiss, OECD and other; the date of issue is required for the first three. Refines decisions 24 and 29 | The law requires it since 01.10.2025, but the ЕСТИ CSV has no column yet, so the app's register is where an inspector sees it. G6 |
| 84 | **Urgent alerts about a guest's way in repeat** on Telegram every `alerts.repeat_minutes` (10–15) until the owner taps "acknowledge". These are: code unconfirmed or failed, "Code not working?", and check-in missing on the arrival day. Better Auth recovery codes are kept in the owner's password manager. Refines decision 70 | A one-shot alert to one person fails when the owner sleeps through it. G7 |
| 85 | **Phase 1 adds nothing for the stay, check-out or after-stay stages.** Until the guidebook ships (phase 2), the `GUESTLINK` message carries the directions and Wi-Fi and the platform chat covers the rest | Owner's choice: keep phase 1 to check-in, ЕСТИ and door codes. G8 |
| 86 | **Languages: English and Bulgarian.** The link message is one text with both languages, Bulgarian first. The guest page opens in Bulgarian when the browser language is `bg`, otherwise in English, and has a switch | Booking.com's guest language is not reliable, and a third language costs legal text to maintain. Revisit with the bookings' nationality mix. G9 |
| 87 | **Same-day bookings close at a cut-off hour** set in Beds24 for all channels (*proposal:* 12:00 Sofia time) | Beds24 sends Auto Action messages in batches, so a later same-day guest could arrive before the link does. G10 |
| 88 | **Retention: ID data is kept 2 years from check-out** (`retention.id_days` = 730), provisional. The O5 e-mail asks whether ЕСТИ's own record covers the duty, and the accountant (O7) can still change it. This meets decision 76's go-live condition. Refines decision 29 | The Minister's order on the register asks for at least 2 years ([research](research/esti-2026-update.md)); ЕСТИ keeps its data 10 years. G11 |
| 89 | **Accepting the house rules is required to submit check-in**, so the door code waits for it too. The text matches the house rules in each listing. **Risk accepted:** house rules are not a legal requirement, so this can conflict with Airbnb's rule that only legally required steps may be a condition of entry. The owner's release access stays the alternative way in. Answers spec question 27; refines decision 26 | Owner's choice, against the review's recommendation to record acceptance without blocking. G12 |
| 90 | **„Ел енд Ди“ ООД is the controller** and holds the Railway, Beds24, Resend and Telegram accounts; „Фортунатус“ ЕООД has no access to guest data. The Railway project moves to a workspace held by „Ел енд Ди“ if KODES is not; „Ел енд Ди“ signs Railway's DPA. The privacy notice names Railway (a US company; EU region; standard contractual clauses in the DPA), Resend, Telegram, SwitchBot and Beds24, with a purpose, legal basis and retention for each kind of data (ID fields, house-rules acceptance, audit log, problem reports). Refines decision 76 | One company in the notice and no processor contract between the two companies. Decision 78 changed the processors. G13 |
| 91 | **Interim process: the ЕСТИ fields are taken on arrival** by the owner or someone on site. The platform chat is not used to ask for them, and the 72 h Auto Action of the roadmap's proposal is not used | Owner's choice. It also removes the late-booking and cut-over problems of a chat request. G14 |
| 92 | **Each guest is saved, encrypted, on the server as soon as it is added** during check-in. Guests entered but never completed are purged on the normal schedule | A reload in an in-app browser would otherwise lose every guest entered so far, and decision 81 needs guests added over time. G15 |
| 93 | **When the camera is blocked** (for example in an in-app browser), the guest first sees "open this page in your browser to scan" with a one-tap copy of the link, then the typed form. Replaces decision 34; P0.3 decides whether a photo fallback is needed later | One scanner to maintain; the typed form works everywhere. G16 |
| 94 | **The door code is also sent in the platform chat, automatically**, once check-in is complete and the code is confirmed. The mechanism is tested in P0.2: the Beds24 message API, or an info item plus an Auto Action (which fires once per booking). A changed code goes by the owner's ready message (decision 67). The PIN therefore also sits in Beds24 and in the platform's message history; the privacy notice says so | A code saved inside an in-app browser may be gone offline. The PIN is unique to the stay and expires at check-out. G17 |
| 95 | **Extensions change the dates of the existing Beds24 booking** (owner routine), so the app handles them as a date change. A follow-on booking as a separate booking is not supported | Airbnb and Booking.com extend the same booking anyway; a second booking would give a second link, new ЕСТИ rows and a gap in the code. G18 |
| 96 | **MRZ scanning is committed for v1.** The "cut MRZ first" rule and the time box of decision 31 are dropped; the typed form stays as the permanent fallback | The live scanner is built and worked on the owner's phone ([phase 0 results](research/phase-0-results.md)). G20 |
| 97 | **Directions and entrance instructions show from the first visit**, before check-in. Any entrance code, like the door code, shows only after check-in | The text holds no personal data and helps the guest plan the trip. G21 |
| 98 | **"New door code"** in the stay detail creates a new PIN, revokes the old one (decision 66) and sends the new code as in decision 94. It is logged | "Replace link" alone leaves a leaked link's code working until check-out. G22 |
| 99 | **The guest pages meet WCAG 2.2 AA.** They are tested in phase 1 with the phone's largest text size and a screen reader, and the door code uses large, high-contrast digits | Older and non-native guests, small in-app browsers. G23 |
| 100 | **Early check-in and late check-out are on request** in the chat. If the owner agrees, they change the stay's check-in or check-out time override; the app recreates the code for the new window, keeping the PIN where the keypad allows (decision 67) | Common with airport arrivals; the code window must follow what the owner agreed. G24 |
| 101 | **"Erase guest data now"** in the stay detail, logged, plus a short owner procedure for erasure requests. During retention only the fields the ЕСТИ register duty requires are kept; the rest (problem-report text and photos, house-rules records) is erased | GDPR erasure requests; the guest has no login. G25 |
| 102 | **Cancelled and no-show stays:** if nothing was submitted to ЕСТИ, their ID data is deleted after `retention.cancelled_grace_days` (*proposal:* 7) in case the cancellation is undone; otherwise it is kept 2 years from the booked check-out date | Retention counts from check-out, which a cancelled stay does not have. G26 |

## What the rescope replaced

Archived decisions (numbers from [the archived log](archive/saas-plan-2026-11-21/decisions.md)) that
no longer hold:

| Archived | Now |
|---|---|
| P1–P4: hosts with 1–30 units, EU expansion, invited then paying hosts, per-unit pricing | Personal app only (decision 1) |
| P5: Property, Unit and Listing model | Two apartments mapped from Beds24 rooms (decision 16) |
| P6, P7, P27: calendar feeds, pending reservations, iCal as a second source | Beds24 API only (decision 13) |
| P17: rule sets per platform and country stored as data | One strict rule set for every channel (decision 7) |
| P19: typed form first, passport scan optional (3 days) | MRZ in v1, about 4 days (decision 31) |
| P24: email is the only alert channel | Email and Telegram (decision 70, which replaced decision 51) |
| T3, T4: Postgres on Neon through Hyperdrive, organization on every row, row-level security | Railway Postgres in the EU, no organization ids (decisions 2 and 78) |
| T5: Better Auth with organizations | Better Auth with one owner account, passkey and authenticator app (decision 78) |
| T6, T7: monorepo with three apps and shared packages | One app with folders by business area (decisions 53 and 58) |
| T11: photos resized in the browser | Thumbnails made with `sharp` (decision 78) |

Still valid from the archive: no Payload CMS (T1), SwitchBot direct (T10), exact dependency versions
(T12), and the guest-link, code and policy decisions carried over above.

## Open questions that could change a decision

| Question | Could change | Answered by |
|---|---|---|
| Does the keypad key list show time-limited codes reliably? | decisions 39 and 41 | P0.1 |
| Does the Beds24 API work on the trial, and can it write info items with the chosen scopes? | decisions 15 and 22 | P0.2 |
| Is MRZ scanning accurate and fast enough on the owner's phone? | decision 31 | P0.3 |
| ~~Is Cloudflare Access Independent MFA on the free plan, with One-time PIN?~~ No longer relevant: Better Auth on Railway (decision 78) | decision 52 | — |
| Which fields does ЕСТИ really require for Bulgarian and EU citizens, and how are children registered? | decision 24 | ЕСТИ support (owner action O5) |
| What do Booking.com and Vrbo allow? | decision 7 | Later research |
| Where does the ЕСТИ average night price come from: settings or the Beds24 price? | decision 15 (scopes) | Owner, before O2 |
| What does Beds24 status `new` mean, and which status do channel imports carry? | decision 64 | P0.2 |
| Can a second code reuse a PIN still listed on the keypad? Does a start time in the past work? Does deleting in the SwitchBot app work when `deleteKey` does not? | decisions 66 and 67 | P0.1 |
| How is the building entrance opened: a smart-intercom code (which brand, who manages it, is there an API?) or a key in a lockbox? | decisions 44, 82, 97 | Owner (O18) |
| When should the owner upload to ЕСТИ: on the guest's "I have arrived", at check-in, or by the evening? | decision 27 | ЕСТИ support (O5) |
| Does Beds24 send the door-code message through its message API or an info item and Auto Action? | decision 94 | P0.2 |
| Do backups of an EU-region Railway database stay in the EU? | decisions 78 and 90 | Railway support |
| How does ЕСТИ match UPD and DEL rows, and is a room move UPD or DEL + NEW? | decision 73 | O5, P0.5 |
| Does a booking held in 761531 block A10 and A11 on other channels? | decision 69 | P0.2, Beds24 support |
| Must house-rules acceptance block submitting check-in? | decision 26 | Owner (product spec question 27) |
| Should codes be created no earlier than 48 h before arrival, even when check-in finishes early, to shorten the exposure of an undeletable code? | decision 38 | Owner |
| Should a held code that overlaps another confirmed stay on the same door be revoked automatically, as an exception? | decision 43 | Owner |
| What does the MRZ expiry field hold on Bulgarian ID cards without an end date (issued to people of 58 and over until 16.06.2024), and do they scan at all? | decision 77 | A real card |

The complete list is in the [roadmap](roadmap.md#open-questions) and the
[product spec](product-spec.md#9-open-questions).
