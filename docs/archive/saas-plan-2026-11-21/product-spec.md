# Product spec

Working name: **apt-manager**. Status: agreed scope for the alpha, 2026-11-21.

## 1. What it is

Software for short-term-rental hosts (Airbnb, Booking.com, VRBO, direct). Each reservation gets a
personal web link. Behind it the guest finds directions, completes the legally required
registration, receives a door code that is unique to the stay, reads guides for the apartment and
can report a problem. The host sees every upcoming stay and what still needs attention.

It will be sold later as a SaaS to small and mid-size hosts (1–30 units), Bulgaria first, then
other EU countries. The alpha serves the owner's own 1–5 apartments.

## 2. People

| Who | Uses | Needs |
|---|---|---|
| Guest | Guest app (web, installable, works offline) | Get in without help, find answers, report problems |
| Host | Console (web, phone first) | See arrivals, send links, trust that codes exist, export registrations |
| Platform staff | Database tools in the alpha, a back office later | Support customers |

## 3. Stages

| Stage | Who uses it | Ends when |
|---|---|---|
| **Alpha** | Owner's own units, one organization | See success criteria in section 8 |
| **Beta** | A few invited hosts, free | Hosts run it without our help |
| **SaaS** | Self-serve signup, paid per unit per month | — |

Everything below describes the alpha unless marked *later*.

## 4. Alpha features

### 4.1 Organization and login
- One organization. Every record stores its organization, so more can be added without a rewrite.
- One user, the owner. Email and password plus a second factor (authenticator app).
- Organization settings: name, logo, colours, default language, time zone, default check-in and
  check-out times.

### 4.2 Places
- **Property**: a physical place with an address, shared entrances, directions and local tips.
- **Unit**: what is rented (an apartment, a room, a whole house). Belongs to one property.
- **Listing**: the unit's page on one booking platform, with its calendar (iCal) link.
- A property with one unit is shown as one thing in the console.
- Each unit stores what the guest register needs: the place's registration number, floor, room and
  a default average nightly price.

### 4.3 Reservations
- **Main source: Beds24** (the owner's channel manager). The host connects Beds24 once with an
  invite code. New and changed bookings arrive by webhook; a pull every 15 minutes catches
  anything a webhook missed. Each booking brings the platform, booking code, guest name, guest
  counts, dates and times, so no confirmation step is needed.
- **Second source: calendar sync**, for hosts without a channel manager. Rules below.
- **Calendar sync** every 15 minutes for each listing.
  - Airbnb events that carry a reservation link become confirmed reservations.
  - Events from other platforms cannot be told apart from host blocks. They become **pending**:
    the host confirms (a reservation) or dismisses (a block) with one tap.
  - An event that overlaps a confirmed reservation of the same unit from another listing is treated
    as a mirrored block and ignored.
- **Manual add** in a few seconds on a phone: unit, dates, platform. Calendar feeds can lag by
  hours, so this is the path for last-minute bookings.
- **Changed dates** update the reservation and its door codes. The host is told if the code was
  already shown to the guest.
- **Missing from the calendar**: only counted after three successful fetches in a row without the
  event. A failed or empty fetch never counts.
  - Code not yet shown and stay not within 24 hours: cancelled automatically, host notified.
  - Otherwise: flagged for the host to decide. Nothing is revoked automatically.
- Each reservation has an optional nightly price that overrides the unit default.

### 4.4 Guest link
- One secret link per reservation.
- **With Beds24:** the app writes the link into the Beds24 booking, and a Beds24 automatic message
  sends it inside the platform's conversation. Nothing to paste.
- **Without Beds24:** the host copies the link with a ready message (Bulgarian or English) and
  pastes it into the platform inbox.
- The console lists reservations whose link is not sent.
- No guest account. The link is the key, so it is long, random, stored hashed and rate-limited.
- The link never shows ID data back after it was submitted.
- What the guest sees depends on the stage of the stay:

| Stage | Guest sees |
|---|---|
| Before check-in | Welcome, dates, area and general directions, local tips, the check-in form |
| Check-in complete | Exact entrance, door code (rules in 4.6), all guides, house rules, help |
| After check-out | Check-out thanks and a neutral reminder that the booking platform will ask for a review |
| 14 days after check-out | Link expired |

### 4.5 Check-in
- One person fills in every guest in the party, children included.
- Fields per guest are exactly what the guest register requires: names, date of birth, sex,
  citizenship, document type, number and issuing country, and the personal number for Bulgarian
  citizens. The document is optional for guests under 18.
- Entry is a typed form with validation. Reading the passport's machine-readable strip with the
  phone camera is a time-boxed extra; nothing depends on it. No document photo is stored.
- The guest accepts the house rules. The accepted version and time are recorded.
- **No email or phone is asked for.** See section 5.
- The host can **release access without check-in** for a guest who refuses or cannot complete it.
  The action is logged.

### 4.6 Door access
Each door on the way in is an **access point** on the property (building entrance, gate) or on the
unit (apartment door). Each has one method:

| Method | Example | Code |
|---|---|---|
| Provider code | SwitchBot keypad | Unique per stay, valid from check-in time to check-out time, created through the lock's API |
| Static code | Lockbox, simple keypad, gate | One code typed in by the host, changed by hand |
| Instructions | Intercom, key handover | No code, text and photos only |

Rules:
- The guest gets a **code only**. There is no unlock button.
- One stay uses the same digits on every provider keypad it needs.
- **When a code is created:** at check-in completion or 48 hours before arrival, whichever is first.
- **When a code is shown:**
  - Provider code: as soon as check-in is complete and the keypad confirms the code exists. It is
    saved on the phone, so it works without mobile data at the door.
  - Static code: only from the arrival day, because it works at any time.
- **Self-correcting:** every few minutes the system compares the codes that should exist with what
  each keypad reports and fixes the difference. Deletion failures are retried; a code that will not
  delete is reported to the host.
- **Failure:** if a code is still unconfirmed 24 hours before arrival the host gets an email. On
  arrival day the guest is shown the fallback access point (the lockbox) instead.
- A "Can't get in" button shows the host's phone number.
- Staff codes are out of scope. *Later.*

### 4.7 Guides
- Guides live in the organization's **library** and are attached to properties or units. Editing a
  guide updates it everywhere. A unit can also have its own notes.
- A guide is a list of fixed **blocks**: text, steps (photo and caption), video, checklist, contact
  card, link button (for example "Open in Maps"), info card (label and value with a copy button).
- Categories: directions, door access, appliances, check-out, local tips, house rules, emergency.
- Each attachment is marked visible **before** or **after** check-in.
- Bulgarian and English. Each block holds both texts; a missing one falls back to the default
  language.
- Photos are resized in the browser before upload. Videos are short clips uploaded as they are.
- After check-in the guides and photos are saved on the phone for offline use; videos on demand.

### 4.8 Problem reports
- The guest can report a problem at any time: category, text, optional photo.
- The host gets an email and marks the report resolved in the console.

### 4.9 Guest registration (ЕСТИ)
- One click exports the pending registrations as a file in the format ЕСТИ accepts for upload.
- The host uploads the file in the ЕСТИ portal and marks the batch as submitted.
- Changed or cancelled stays produce correction rows in the next export.
- Automatic submission is *later* (section 7).

### 4.10 Console
- **Today**: arrivals and departures for the next 7 days with four statuses each (link sent,
  check-in, door code, registration), and a "needs attention" list.
- "Needs attention" contains: pending reservations, links not sent, unconfirmed codes, codes that
  will not delete, stays missing from the calendar, failing calendar feeds, open problem reports,
  registrations waiting for export.
- Reservations, places, access points, guide library and editor, registration export, settings.
- Email alerts to the host for: unconfirmed code, calendar feed failing, stay missing from the
  calendar, new problem report, new pending reservation.

### 4.11 Data protection
- ID fields and door codes are encrypted in the database with a key the database does not hold.
- ID fields are deleted automatically after the legal retention period. The period is not yet
  confirmed (section 9); it is a setting.
- Every view or export of guest ID data is written to an audit log.
- Data is stored in the EU.

## 5. Booking-platform rules

Airbnb's policy for reservations booked on or after 20 November 2026
([help article 4169](https://www.airbnb.com/help/article/4169)) limits what a host may ask of a
guest. The alpha applies the strictest reading to **every** platform, because Booking.com's and
VRBO's rules are not checked yet.

| Topic | Rule in the alpha | Why |
|---|---|---|
| ID data | Only the fields the guest register requires | Personal data may be requested only where law requires it |
| Listing text | Each listing's "additional rules" states that registration is required by Bulgarian law | Airbnb requires disclosure and may ask for evidence |
| Door code behind check-in | Allowed, with the host release button | Requiring registration elsewhere to gain entry is allowed only for a legal requirement; guests must have another way in on request |
| Email or phone | Not asked | Not legally required |
| Stay rating, arrival survey | Not offered | Surveys on a separate website are not allowed |
| Review request | Neutral reminder only | Asking for a review on the platform is not restricted |
| Guides, problem reports | Offered | Optional apps that help during the stay are allowed |

These rules are stored as a **rule set per booking platform and country**, so another platform or
country can differ without code changes.

## 6. Not in the alpha

| Later, already designed for | Not planned |
|---|---|
| Team roles (manager, cleaner, unit owner) and per-property access | Payments from guests (tourist tax, upsells, deposits) |
| Back office, plans, unit limits, support login | SMS, WhatsApp, push notifications |
| Branded subdomain per customer, custom domains | Native mobile apps |
| Lock brands beyond SwitchBot (Seam or direct integrations) | |
| Fixed link per unit, with a secret only the real guest has | |
| Automatic ЕСТИ submission, other countries' registers | |
| More PMS integrations (Hostaway, Smoobu, Hospitable) | |
| Starter templates, AI-drafted translation, more languages | |
| Dark theme | |
| Ratings and review reminders where the platform allows them | |
| ID verification as a paid add-on | |
| Staff door codes | |

## 7. Design direction

Warm boutique editorial: the feel of a small hotel's printed welcome book. Serif headings, warm
paper tones, generous photography, calm pacing. Light theme in the alpha. Brand name, logo and
domain are placeholders stored as settings.

## 8. Alpha success criteria

1. Ten real stays in a row on one unit complete the whole path (link, check-in, working code,
   registration export) without the host rescuing any of them.
2. Then all units for four weeks.
3. No code failure goes unnoticed: each one either raised an alert at least 24 hours before
   arrival or the fallback worked.
4. No person received a code for a stay that was not theirs.

## 9. Open questions

| Question | Who | Blocks |
|---|---|---|
| How are children registered in ЕСТИ? | Owner asks ЕСТИ support | Check-in form rules |
| Which fields does the law require for Bulgarian and EU citizens? The law text lists counts and dates only; the upload format asks for more | Owner asks ЕСТИ support | What the form may ask |
| How long must guest ID data be kept? | Owner asks accountant or lawyer | Purge setting |
| Does SwitchBot's keypad list show time-limited codes reliably? | Hardware test in phase 0 | Code confirmation design |
| What do Booking.com and VRBO allow hosts to ask guests? | Research | Rule sets for those platforms |
| May one software provider submit to ЕСТИ for many hosts? Is a fixed IP address required? | Owner asks ЕСТИ / e-government ministry | Automatic submission in the SaaS |
| Will SwitchBot permit commercial API use? | Owner asks SwitchBot | Selling SwitchBot support |
| Does Beds24's API deliver bookings, guest data and writable fields as its docs say? Can an automatic message include a field our app writes? | Phase 0 test on the owner's account | Reservation import and link delivery |
| Does Seam's no-resale clause allow a multi-customer product, and at what price? | Research before beta | Lock strategy and pricing |
