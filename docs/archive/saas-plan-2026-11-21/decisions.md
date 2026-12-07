# Decision log

Decisions taken on 2026-11-21, with the reason for each. Later entries override earlier ones.
"Review" marks a decision changed by the adversarial review at the end of that day.

## Product

| # | Decision | Reason |
|---|---|---|
| P1 | Customer: small and mid-size hosts, 1–30 units | Largest segment; underserved by tools built for property managers |
| P2 | Bulgaria first, then EU countries one at a time | Guest registration differs per country; each is a plugin |
| P3 | Own units first, then invited hosts for free, then self-serve | Prove it on real stays before selling |
| P4 | Price per unit per month with feature tiers and add-ons | The norm in this market (about €4–10 per unit) |
| P5 | Property → Unit → Listing | Fits apartments in one building, rooms in a house and units listed on several platforms |
| P6 | Reservations from calendar feeds plus manual entry; no PMS yet | Works for every host; PMS integrations follow demand |
| P7 | Non-Airbnb calendar events need the host's confirmation | Those feeds do not distinguish bookings from blocks |
| P8 | One secret link per reservation; no fixed per-unit link in the alpha (Review) | A fixed link plus public booked dates would let a stranger claim a stay and get the code |
| P9 | Code only, no unlock button | Works without mobile data once known |
| P10 | Provider codes are shown once check-in is complete and the keypad confirms them; static codes only from arrival day (Review) | Time-limited codes cannot be used early, and showing them early lets the phone save them for offline use |
| P11 | Codes are kept correct by a recurring compare-and-fix job (Review) | SwitchBot's API can fail silently on create and on delete |
| P12 | A stay missing from the calendar is never revoked automatically once its code was shown or arrival is near (Review) | A failed feed must not lock out guests |
| P13 | Fallback: lockbox code plus a host alert | A code failure must never leave a guest outside |
| P14 | Check-in asks only for fields the guest register requires; no email or phone (Review) | Airbnb policy for bookings from 20 Nov 2026 |
| P15 | No stay ratings, arrival survey or selective review requests; neutral review reminder only (Review) | Same policy: no surveys on a separate website |
| P16 | Host can release access without check-in (Review) | Guests must have another way in on request |
| P17 | Rules per booking platform and country are data (Review) | Platforms and countries differ and change |
| P18 | ЕСТИ: upload file first, automatic channel later | The automatic channel needs approval we do not control |
| P19 | Typed form first; passport-strip reading is optional (Review) | Camera reading in a phone browser is unreliable; some documents have no strip |
| P20 | No identity verification; a slot for a paid add-on later | Cost and friction outweigh the benefit at this size |
| P21 | Guides are fixed block types in a shared library | Easy on a phone, consistent look, translatable block by block |
| P22 | Bulgarian and English only | Owner's choice; more languages are an addition |
| P23 | No payments from guests | Owner's choice |
| P24 | Email is the only notification channel | Owner's choice |
| P25 | Staff door codes later | Not needed for the alpha; the grant model allows it |
| P26 | Average nightly price: unit default with an optional per-stay override (Review) | Avoids knowingly wrong figures in a state register |
| P27 | The owner moves to Beds24; the alpha reads reservations through the Beds24 API, with calendar feeds as the second source. Overrides P6 for the alpha | Every Beds24 account has an API; it gives guest data for every platform and lets Beds24's automatic messages deliver our link, removing the manual pasting |

## Technology

| # | Decision | Reason |
|---|---|---|
| T1 | No Payload CMS | Hosts will not use a CMS admin; the product is workflows, not content; 4.0 beta had open Postgres data-integrity bugs, thin multi-customer support and no two-factor login |
| T2 | TanStack Start on Cloudflare Workers, not Next.js on Railway | One platform for apps, scheduled work, files and customer domains; stable since 13 Oct 2026 |
| T3 | Postgres on Neon in the EU through Hyperdrive, with Drizzle | Mature; allows database-level row security; easy to move |
| T4 | Shared database, organization on every row, scoping in one layer; row security on before the first outside customer | Standard for small-business SaaS; one tenant needs no second net yet |
| T5 | Better Auth | Organizations, roles, two-factor and Stripe billing built in |
| T6 | Monorepo with three apps (guest, console, jobs) and shared packages | The guest app must never ship host code and will serve customer domains |
| T7 | One domain package with enforced folders per business area | Real boundaries with little boilerplate; splittable later |
| T8 | Interfaces only where there is outside I/O or more than one implementation | Avoids ceremony |
| T9 | Cron only in the alpha; no Queues, Workflows or Durable Objects (Review) | Five locks do not need them; fewer moving parts |
| T10 | SwitchBot direct for the owner's units; other brands later through Seam or direct | Seam does not support SwitchBot; SwitchBot's terms allow personal use only |
| T11 | Photos resized in the browser before upload | No extra service in the alpha |
| T12 | Exact dependency versions | Young framework; predictable builds |

## Accepted risks

| Risk | Accepted because |
|---|---|
| SwitchBot terms say personal use only | Owner's own units; manual codes are the fallback; revisit before selling |
| Framework is five weeks past 1.0 | It stores no data; business rules do not depend on it |
| Links are pasted by hand | Fine for 1–5 units; a PMS integration or a safe per-unit link solves it later |
| ЕСТИ upload is not "immediate" as the law words it | Same as today's manual practice; the automatic channel is applied for |

## Research

Notes behind these decisions are in [research/](research/). They were gathered on 2026-11-21 and
mark what could not be confirmed.
