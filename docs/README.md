# apt-manager docs

apt-manager is a personal web app for the owner's two short-term-rental apartments, **Elegance Expo
A10 and A11** (жк Дружба 2, ул. „Обиколна“, бл. 647, вх. А, ет. 3, ап. 10 and 11, Sofia 1582). Each booking gets a private link.
Behind it the guest registers the party for ЕСТИ, gets a door code for the stay, reads the welcome
book and can report a problem. Beds24 stays the hub for bookings, prices, channels and messages.

**Last revised 2026-12-09.** The app is built and runs on Railway (production and staging), deployed from `master` on GitHub
after CI passes. [architecture.md](architecture.md), [data-model.md](data-model.md) and [decisions.md](decisions.md) describe the
code as it is today; the dated status notes below are history.

Status, 2026-11-22: planning is done, revised after a review of the docs the same day
([decisions 64–76](decisions.md#changes-after-the-doc-review-2026-11-22)), and phase 0 (proof
tests) is next. The app was rescoped from a
SaaS plan on 2026-11-22 ([decision 1](decisions.md#scope-and-product)); that plan is in the
[archive](#archive).

Update, 2026-11-24:
- The MRZ spike (since deleted: `spikes/mrz-scan` is in git history, and `pnpm bench:mrz` measures the reader now) now has a live in-page scanner that guides the guest through the back and front of
  an ID card or a passport page, and reads Cyrillic names from the front. The front scan was dropped on 2026-12-07 (below).
- The RegiX application pack for automatic ЕСТИ submission is drafted in [regix/](regix/README.md); not sent yet.

Update, 2026-12-07 ([decision 77](decisions.md#changes-after-the-mrz-spike-2026-12-07)):
- The scanner reads only the code lines: the back of an ID card or the passport photo page. The front scan and its
  printed-text reading are gone; the last version with them is commit `31f8168`.
- The date of issue is worked out from the expiry date in the code lines, using the validity rules of Bulgarian ID
  cards and passports. For other documents the guest types it.
- Bulgarians' Cyrillic names are suggested from the Latin names, and the guest checks them.

Update, 2026-12-07 (decisions 78–102):
- Hosting moved to Railway, EU region ([decision 78](decisions.md#hosting-change-2026-12-07)): an always-on TanStack
  Start app, Railway Postgres, a bucket for photos and videos, scheduled jobs inside the app and Better Auth for the admin. It
  replaced the Cloudflare Workers plan. The first deploy and its results are in
  [research/phase-0-results.md](research/phase-0-results.md).
- The owner went through the guest journey review and took 24 decisions
  ([79–102](decisions.md#guest-journey-review-2026-12-07)), including that MRZ scanning is committed for v1. The review
  is in [research/guest-journey-review.md](research/guest-journey-review.md). Entrance method (G1) and ЕСТИ upload
  timing (G19) are still open.

## Start here

| Doc | What it answers |
|---|---|
| [product-spec.md](product-spec.md) | What v1 does: guest link, check-in with MRZ scan, ЕСТИ export, door codes, guidebook, problem reports, admin, alerts. Platform rules, non-goals, success criteria, open questions |
| [architecture.md](architecture.md) | Stack (since decision 78: Railway, EU region), folder layout, interfaces at the external seams, main flows, scheduled jobs, security, testing |
| [data-model.md](data-model.md) | Tables, states and retention |
| [pricing-strategy.md](pricing-strategy.md) | Price tiers (€85/€105/€125, €70 long-stay floor), 2026–27 event calendar, which Airbnb and Booking.com promotions stay on or off, how prices are pushed through Beds24 |
| [roadmap.md](roadmap.md) | Phase 0 proof tests with pass/fail criteria, phases 1–3 with estimates, the interim manual process, owner actions, open questions |
| [decisions.md](decisions.md) | Every decision with its reason, including the rescope and the rules that follow from Airbnb's policy |
| [adr/](adr/README.md) | Architecture decision records for growing into a multi-host product: tenancy, deferred work, data keys, auth, the flow signature, and what is deliberately not built yet |
| [runbook.md](runbook.md) | For the owner: sign everyone out, reset the login, rotate a data key, free a stuck job, pause door codes, restore a backup, refresh the test fixtures, find the logs |
| [../CLAUDE.md](../CLAUDE.md) | Short rules for AI agents and new contributors: layers, doors, how to add a flow, port, migration, server function or environment variable, commands |
| [regix/](regix/README.md) | RegiX application pack for automatic ЕСТИ submission: the filled application (Приложение № 4) and power of attorney, steps, the question e-mail to МИДТ |

Suggested reading order: the owner reads the product spec, the roadmap's interim process and owner
actions. A developer reads `../CLAUDE.md` and the architecture first, then the others and the research notes behind the part being built.

## Key ids

These are references, not secrets. Tokens and keys live in the gitignored `.secrets/` folder and are
never written into the docs.

| What | Id |
|---|---|
| Beds24 property | 369898 |
| Beds24 rooms | A10 = 761494, A11 = 761495, virtual Booking.com room "Elegance Expo (Booking.com)" = 761531 |
| Airbnb listings | A10 = 1813094780167823505, A11 = 1820294673961701714 |
| Booking.com | Property 17671100, room type 1767110001 "One-Bedroom Apartment" (quantity 2), rate plan 70844977 |
| Vrbo listings | A10 = 5571483, A11 = 5571492 |
| Operator (ЛИДО) of both apartments | „Ел енд Ди“ ООД, ЕИК 123034984 |
| Developer of the app | „Фортунатус“ ЕООД, ЕИК 206094745 |
| ЕСТИ place identifiers (checked in the ЕСТИ portal 2026-11-24) | A10 „Елеганс Експо 10“ СФ-3РФ-1Ц9-А0, A11 „Елеганс Експо 11“ СФ-3РШ-1Ц9-А0. The third character is the DIGIT 3; Vrbo's copies show the Cyrillic letter З |

## Research notes

Each note marks what could not be confirmed. Newer notes win where they disagree with older ones.

| Note | Covers | Date | Use for v1 |
|---|---|---|---|
| [beds24-api.md](research/beds24-api.md) | Beds24 API V2 as the booking source: auth and scopes, `GET /bookings`, booking webhooks, virtual room 761531, writing the `GUESTLINK` info item, Auto Actions, cancellations | 2026-11-22 | Yes |
| [cloudflare-stack.md](research/cloudflare-stack.md) | TanStack Start on Workers, D1, R2, cron, admin login with Cloudflare Access or Better Auth, Telegram and Resend, offline PWA | 2026-11-22 | No: superseded by [decision 78](decisions.md#hosting-change-2026-12-07) (Railway). Background only |
| [esti-2026-update.md](research/esti-2026-update.md) | ЕСТИ re-checked: the 01.10.2025 law change (document issue date), what each guest must give and what the code strip covers, no home address, the RegiX application process and questions for the authorities | 2026-11-22 | Yes. Supersedes parts of the two files below |
| [guest-journey-review.md](research/guest-journey-review.md) | The guest's path from booking to after the stay, checked against all docs: what is missing per stage, owner decisions G1–G26, doc fixes, content to write | 2026-12-07 | Yes |
| [phase-0-results.md](research/phase-0-results.md) | Results of the phase 0 proof tests, newest first: P0.3 (MRZ scan), and P0.4 parts 1 to 4 (app skeleton on Railway, admin login and CSRF, scheduled jobs, service worker) | 2026-12-07 | Yes |
| [bg-document-validity.md](research/bg-document-validity.md) | Bulgarian ID card and passport validity by age and issue date (ЗБЛД чл. 30 and 36), used to work out the date of issue from the MRZ expiry date; open points (cards without an end date) | 2026-12-07 | Yes |
| [mrz-esti.md](research/mrz-esti.md) | MRZ scanning in a phone browser, Bulgarian ID card and passport layouts, mapping MRZ fields to ЕСТИ | 2026-11-22 | Yes |
| [esti-switchbot.md](research/esti-switchbot.md) | ЕСТИ legal duty, fields, CSV and RegiX channels; SwitchBot Open API keypad codes and their reliability | 2026-11-21 | Yes. Written for the earlier Next.js plan, but the facts still apply |
| [beds24-features.md](research/beds24-features.md) | What Beds24 does on its own (guest portal, guide, check-in, ЕСТИ, locks, messages) and its marketplace apps | 2026-11-22 | Background: why the app exists |
| [beds24-migration.md](research/beds24-migration.md) | Moving from Hospitable to Beds24: signup, pricing, channel connections | 2026-11-21 | Background |
| [integrations-market.md](research/integrations-market.md) | Seam, other PMS APIs, competitors, pricing | 2026-11-21 | SaaS-era background only |
| [payload4-beta.md](research/payload4-beta.md) | State of Payload CMS 4.0 beta | 2026-11-21 | SaaS-era background; led to dropping Payload |

## Archive

[archive/saas-plan-2026-11-21/](archive/saas-plan-2026-11-21/) holds the SaaS plan of 2026-11-21:
product spec, architecture, data model, roadmap and decisions. It is **no longer binding**; the
[decision log](decisions.md#what-the-rescope-replaced) lists what it replaced.

Still useful from it: the check-in, door-code reconciler and ЕСТИ export flows, the access-grant
states and the registration rows in the data model. Out of scope now: organizations, roles, plans,
Neon and Hyperdrive, the monorepo, iCal sync and other PMS adapters.

Links inside the archived docs that point to `research/` refer to this folder's
[research/](research/), not to a folder inside the archive.

## Conventions

- **Assumption** marks a choice made where nothing was decided or confirmed; it can change.
- **Proposal** marks a threshold or procedure that the owner has not accepted yet.
- **Unconfirmed** outside facts go into each doc's open questions, not into the text as fact.
- Dates are absolute (for example 2026-11-22). Durations are focused working days.
- Docs are in English; Bulgarian terms (ЕСТИ, ЕГН, ЕИК) are kept as they are.
