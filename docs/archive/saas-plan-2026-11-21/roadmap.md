# Roadmap

Status: plan for the alpha, 2026-11-21. Durations are estimates for focused work. Together they
come to 10–12 weeks, the top of the 2–3 month target, with no slack.

The order follows two rules: test the riskiest parts first, and give real guests something useful
as early as possible. Door access is built last but tested first.

A detailed task list is written for each phase when it starts, because phase 0 will change details.

## Phase 0: prove the risky parts (1–2 weeks)

| Work | Question it answers |
|---|---|
| **SwitchBot test on a real keypad.** Create a time-limited code through the API; read the keypad's code list; try the code inside and outside its time window; delete it; repeat with the hub unplugged | Can we confirm that a code exists? How long does it take? Does deletion work? What does an offline hub look like? |
| **Platform test.** A TanStack Start page on a Worker that reads and writes Neon through Hyperdrive with Drizzle, inside a transaction that sets the organization; Better Auth with organizations and two-factor; a cron Worker using the same packages | Does the chosen stack work together as assumed? |
| **Beds24 test on the owner's account.** Connect with an invite code; pull bookings; receive a webhook; write a test value into a booking and send it in an automatic message to a test booking | Does Beds24 give us guest data and deliver our link as documented? |
| **Real calendar feeds.** Fetch the feed of every listing, inspect the contents, look for the same stay in two feeds; save anonymised copies as test data | Are our rules for classifying and merging events right? |
| **Repository skeleton.** Workspaces, CI, lint and import rules, design tokens, language files, staging deploy | — |

Done when: both tests pass or the design is changed to fit what they showed, and an empty skeleton
deploys to staging from CI.

## Phase 1: places and guides (about 2 weeks)

- Console: login with two-factor, organization settings, properties, units, listings.
- Guide library and block editor, photo and video upload, Bulgarian and English.
- Guest app: a stay link shows the welcome screen and guides. Reservations are typed in by hand.

Done when: a real guest uses the guide during a real stay.

## Phase 2: reservations (about 2 weeks)

- Beds24 connection: webhooks, the 15-minute pull, guest link written back for automatic messages.
- Calendar sync as the second source, pending reservations with confirm and dismiss, manual add.
- Changed dates and "missing from the calendar" handling.
- Today screen and the "needs attention" list.
- Copy link with message; link-sent tracking.
- Email alerts to the host.

Done when: for one week the reservation list matches the booking platforms with no correction
beyond confirming pending ones.

## Phase 3: check-in and registration (about 2 weeks)

- Rule set for Bulgaria; check-in form for the whole party; house-rules acceptance.
- Field encryption, audit log, purge job.
- ЕСТИ upload file; export and submitted tracking; correction rows.
- Host button to release access without check-in.
- Time-boxed to three days: reading the passport strip with the camera. Dropped if it is not
  reliable by then.

Done when: ЕСТИ's upload accepts an exported file.

## Phase 4: door access (about 2 weeks)

- Access points and methods; SwitchBot account connection.
- Code creation, the reconcile job, confirmation, expiry.
- Show rules in the guest app; fallback access point; "Can't get in".
- Alerts for unconfirmed codes, failed deletions and an offline hub.

Done when: five stays on one unit get codes that are created, confirmed and expired with no manual
step, and unplugging the hub produces an alert and the fallback.

## Phase 5: offline, problem reports, hardening (1–2 weeks)

- Offline saving of the code, directions and guides.
- Problem reports with photo.
- Accessibility and visual checks at phone, tablet and desktop widths.
- Security headers, error tracking, a backup-and-restore drill.

Done when: the alpha success criteria in the [product spec](product-spec.md) start counting.

If time runs short, cut in this order: passport-strip reading, video blocks, photos on problem
reports.

## Before the first outside host (beta gate)

- [ ] Database row-level security switched on.
- [ ] Manager role and invitations; then cleaner and unit-owner roles.
- [ ] Back office: create an organization, set its plan and unit limit, support login with audit.
- [ ] Branded subdomain per organization.
- [ ] Rule sets checked for Booking.com and VRBO.
- [ ] A lock option for hosts without SwitchBot, with a price that covers its cost.
- [ ] An answer on ЕСТИ submission for many hosts; the machine channel built if the answer is yes.
- [ ] Data processing agreement, privacy notice, list of sub-processors.
- [ ] Onboarding flow and starter templates.

## Owner's actions

These do not depend on code. The first four have outside waiting time.

| # | Action | Needed for |
|---|---|---|
| 1 | Email ЕСТИ support (esti.mn@tourism.government.bg): how children are registered; which fields are required for Bulgarian and EU citizens; whether a software provider may submit for many hosts; whether a fixed IP address is required | Phase 3, beta |
| 2 | Apply for the automatic ЕСТИ channel with the company's ЕИК | Beta |
| 3 | Ask an accountant or lawyer how long guest ID data must be kept | Phase 3 |
| 4 | Ask SwitchBot about commercial use of the API | Beta |
| 5 | Read [Airbnb help article 4169](https://www.airbnb.com/help/article/4169) and add the registration notice to each listing's "additional rules" | Before the first real guest check-in |
| 6 | Move from Hospitable to Beds24 before the Hospitable trial ends (about 30 Nov 2026), then create a Beds24 API invite code | Phase 0 |
| 7 | Provide the SwitchBot API token and secret, and name the keypad for the test | Phase 0 |
| 8 | Collect each unit's tourist-register number, floor and room | Phase 3 |
| 9 | Create the accounts: Cloudflare, Neon, Resend, Sentry, GitHub repository | Phase 0 |
