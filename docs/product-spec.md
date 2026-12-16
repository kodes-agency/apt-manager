# Product spec

**apt-manager v1.** Status: agreed scope, 2026-11-22, revised after the doc review the same day.
**Revised 2026-12-07:** hosting moved to Railway ([decision 78](decisions.md#hosting-change-2026-12-07)); the
scanner is a live, guided scanner that reads only the code lines ([decision 77](decisions.md#changes-after-the-mrz-spike-2026-12-07));
and the owner's answers to the guest journey review are applied
([decisions 79–102](decisions.md#guest-journey-review-2026-12-07)).
This spec replaces the SaaS-era spec in
[archive/saas-plan-2026-11-21/](archive/saas-plan-2026-11-21/product-spec.md).

Related docs: [architecture](architecture.md), [data model](data-model.md), [roadmap](roadmap.md),
[decisions](decisions.md). Research notes: [Beds24 API](research/beds24-api.md),
[ЕСТИ and SwitchBot](research/esti-switchbot.md), [MRZ and ЕСТИ](research/mrz-esti.md),
[phase 0 results](research/phase-0-results.md) and the [guest journey review](research/guest-journey-review.md).

How to read this spec:
- **Assumption** marks a choice we made where nothing was decided or confirmed. It can change.
- An external fact that is not confirmed is listed in [section 9](#9-open-questions), not stated
  as fact.
- Numbers that can change (hours, days, times) are settings. Their keys and defaults are listed
  once, in the [data model](data-model.md#settings-and-places); this spec names the key.

## 1. What it is

A personal web app for the owner's two short-term-rental apartments. Each booking gets a private
link. Behind that link the guest registers the party as Bulgarian law requires (ЕСТИ), receives a
door code that works only for that stay, reads the welcome book and can report a problem. The owner
sees every upcoming stay and what still needs attention.

Beds24 remains the hub for bookings, prices, channels and guest messages. The app does only what
Beds24 does not do (see [section 7](#7-non-goals)).

- **One admin user**: the owner. There are no other users and no roles.
- **SaaS later, maybe.** v1 keeps light seams at the external services (Beds24, SwitchBot, ЕСТИ,
  notifications, file storage) and builds nothing else for a SaaS.

### Words used

| Word | Meaning |
|---|---|
| Stay | One Beds24 booking for one apartment, with its guests, link, door code and ЕСТИ rows |
| Guest link | The secret web address the guest opens. It is the guest's only key to the app |
| Lead guest | The guest who fills in the check-in form. Their own details and the house-rules acceptance are enough to release the door code (decision 81) |
| Check-in | The online form where the lead guest enters their own details and, now or later, the other guests' details. It is not the arrival |
| Access point | A door or box on the way in, such as the building entrance, an apartment door or the lockbox |
| Reconciler | A background job that compares the door codes that should exist with the codes on each keypad and fixes differences |
| Confirmed code | A code the app found in the keypad's key list. This is necessary, but it does not prove the keypad accepts it |
| Protected code | A code the guest has already seen, for a stay that is near (see 3.4). It is never revoked automatically |
| MRZ | The machine-readable lines at the bottom of a passport or ID card |
| ЕСТИ | Единна система за туристическа информация, Bulgaria's register of accommodated guests |

## 2. Property and channel setup

**Elegance Expo**: жк Дружба 2, бл. 647, вх. А, ет. 3, Sofia 1582. Both apartments are in the same
building, near Inter Expo Center and the metro.

| Apartment | Beds24 room | Airbnb listing | Vrbo listing | Booking.com |
|---|---|---|---|---|
| A10 | 761494 (quantity 1) | 1813094780167823505 | 5571483 | Shared room type, below |
| A11 | 761495 (quantity 1) | 1820294673961701714 | 5571492 | Shared room type, below |

- **Beds24** property 369898 is the channel manager and PMS.
- **Booking.com** property 17671100 has one room type, 1767110001 "One-Bedroom Apartment", with
  quantity 2 and rate plan 70844977. In Beds24 it maps to the virtual room "Elegance Expo
  (Booking.com)" 761531 (quantity 2). That room depends on A10 and A11 with "Sum of all bookings"
  and "Assign to first available dependency room".
- **ЕСТИ place identifiers** (ЕСТИ portal, „Места за настаняване“, checked 2026-11-24): A10 „Елеганс Експо 10“
  СФ-3РФ-1Ц9-А0, A11 „Елеганс Експо 11“ СФ-3РШ-1Ц9-А0, type „Апартаменти за гости“, address ул. „Обиколна“, бл. 647,
  вх. А, ет. 3, ап. 10 / ап. 11. The third character is the DIGIT 3; Vrbo shows the Cyrillic letter З instead, which
  would not match.
- **Current state:** the Beds24 account is still on trial, and channel sync is waiting on Beds24
  support. Bookings are accepted from 1 December 2026; November is blacked out.

What the Booking.com setup means for the app:

| Case | Beds24 `roomId` | App behaviour |
|---|---|---|
| Normal Booking.com booking | 761494 or 761495 (placed automatically; inferred from Beds24's docs, checked in phase 0) | Treated like any booking for that apartment |
| Multi-night booking that would need a room change | 761531 (stays in the virtual room) | **Unassigned**: no door code and no apartment-specific content. The owner is alerted **urgently, at once**, to place it in Beds24 |
| Booking moved to the other apartment later | Same booking id, new `roomId` | The door code moves to the new apartment (see 3.4) |

A booking left in 761531 is, by Beds24's own rule, one that does not fit one apartment for the
whole stay. Placing it usually means moving another booking first. *Assumption:* v1 does not
support a stay split across A10 and A11. The owner places the booking in one apartment, moving
another booking if needed; if that is impossible, the owner handles access and ЕСТИ for that stay
by hand. Whether a booking held in 761531 blocks A10 and A11 on Airbnb and Vrbo is an open
question (overbooking risk).

After a manual room move, the owner sets the booking's "Allow Channel Modifications" to "All except
room changes", so that a later Booking.com update does not move it back.

**Until the app is live:** a Beds24 Auto Action sends the lockbox code, and the owner enters guests
in ЕСТИ by hand (see the [roadmap's interim process](roadmap.md#interim-process-from-1-dec-2026-until-phase-1-is-live)).

## 3. What v1 does

### 3.1 Guest link

- The app reads bookings from the Beds24 API V2: a booking webhook (about one minute after a
  change) plus a periodic pull that catches anything the webhook missed.
- A link is created only for **booked** stays: Beds24 status `confirmed`, and *assumption:* `new`,
  which is treated as booked until phase 0 shows what it means (decision 64). Airbnb requests and
  inquiries wait until they are confirmed. There is one unique link per booking and no shared link
  per apartment.
- The token is long and random. Only its hash is stored, requests are rate-limited, and the link
  stops working after the stay. *Assumption:* it works until 23:59 Sofia time on the day after
  check-out (`links.grace_days` = 1).
- **Delivery:** the app writes the link into the Beds24 booking as info item `GUESTLINK`. For Airbnb,
  Booking.com and Vrbo, use either direct booking chat (`GUEST_LINK_CHAT=on`) or a Beds24 Auto
  Action gated on that info code. The two options must never run together.
  The message therefore goes out only after the link exists. It is one text in English and
  Bulgarian, Bulgarian first (decision 86). The wording is checked against the platform rules in
  [section 6](#6-booking-platform-rules). The app writes `GUESTLINK` only for
  stays arriving on or after the cut-over date (`links.cutover_on`); see the
  [roadmap](roadmap.md#interim-process-from-1-dec-2026-until-phase-1-is-live).
- Direct chat uses the existing booking follow-up and five-minute job. A provider template uses
  Beds24 batches. Check the booking thread before sending a link manually, especially after an error.
- **Same-day bookings** close at a cut-off hour set in Beds24 for all channels (*proposal:* 12:00
  Sofia time), so that a later same-day guest cannot arrive before the link does (decision 87).
- Guest links and owner alerts use the property's custom domain in production. The
  owner adds it to Booking.com's approved links (Extranet, Messaging preferences, Security
  settings), because Booking.com blocks links from other domains in host messages. A test with a
  real Booking.com booking, showing that the link arrives and opens, is a go-live condition for
  phase 1 (decision 79).
- **Language:** English and Bulgarian only. The guest page opens in Bulgarian when the browser
  language is `bg`, otherwise in English, and has a switch (decision 86).
- If a booking is cancelled, the link shows "booking cancelled" and nothing else. **Exception:** if
  the stay's code is protected (3.4), the link and the code are both kept, with a neutral notice,
  until the owner decides. "Revoke now" in the admin revokes both.
- **Resend** (owner): the admin reads the current link back from the Beds24 booking (the
  `GUESTLINK` info item) and shows it with a ready message in English or Bulgarian to paste into the
  platform inbox. The link does not change, so a guest who saved the page keeps it.
- **Replace** (owner), for a link that may have leaked: it kills the old link, creates a new one,
  updates the same Beds24 info item and shows the new link with the same ready message. It is
  logged.
- Once ID data has been submitted, the link never shows it again. Only guest names and a "complete"
  mark are shown.

### 3.2 Online check-in

The lead guest enters their **own** details at minimum, and the details of the other guests, children
included, now or later. The other guests can be added later through the link, each with their own
arrival date (decision 81). The booking's adult and child counts are shown. *Assumption:* a
different number of guests gives a warning, not a block. Until everyone booked is entered, the stay
shows "guests missing".

A guest is **draft** while being entered and becomes **confirmed** when the person filling in taps
"Save guest" after checking the fields. Only confirmed guests count for "guests missing" and get ЕСТИ
rows.

Only the fields ЕСТИ requires are asked:

| Field | Asked of | Notes |
|---|---|---|
| First name, last name | Everyone | Bulgarians in Cyrillic; foreigners as printed in the document |
| Father's name | Bulgarians | ЕСТИ `MiddleName`; Cyrillic |
| Date of birth | Everyone | |
| Sex | Everyone | ЕСТИ accepts only M or F |
| Citizenship | Everyone | Decides which rules apply (four groups, below). Kept in the app; it is not an ЕСТИ CSV column |
| ЕГН | Bulgarian citizens | 10 digits. A failed checksum gives a warning only |
| Document type | Everyone; optional under 18 | ID card, passport or driving licence |
| Document number | Everyone; optional under 18 | Up to 20 characters |
| Issuing country | Everyone; optional under 18 | Exported as a 2-letter ISO code |
| Document date of issue | Bulgarian, EU/EEA/Swiss and OECD citizens; optional under 18 | Required since 01.10.2025 ([research](research/esti-2026-update.md#2-what-must-be-recorded-per-guest)). Stored in the guest's encrypted ID fields, purged with them and shown in the admin register. The ЕСТИ CSV has no column for it yet (decision 83) |

- The required fields per citizenship group (four groups: Bulgarian, EU/EEA/Swiss, OECD and other;
  the date of issue is required for the first three, decision 83) are kept in one table in the
  app, so ЕСТИ support's answer to questions 1 and 2 is a configuration change.
- **No email, no phone and no document photo** are asked for. The Airbnb policy in
  [section 6](#6-booking-platform-rules) explains why.
- **House rules:** the guest accepts them, and **acceptance is required to submit check-in**, so the
  door code waits for it too (decision 89). The text (English and Bulgarian) is kept in settings
  with a version number that goes up on every save, and matches the house rules in each listing.
  The app records the version and the time. Risk accepted: house rules are not a legal requirement
  (see [section 6](#6-booking-platform-rules)). The owner's release access stays the alternative
  way in.
- **Privacy notice:** the check-in page shows a short English and Bulgarian notice. It names the
  controller, „Ел енд Ди“ ООД (with its ЕИК); why the data is held (the legal duty: GDPR
  Art. 6(1)(c) and Tourism Act Art. 116); and who receives it: the Ministry of Tourism through
  ЕСТИ, and the processors Railway (a US company; EU region; standard contractual clauses in its
  DPA), Resend, Telegram, SwitchBot and Beds24. For each kind of data (ID fields, house-rules
  acceptance, audit log, problem reports) it gives a purpose, a legal basis and a retention period.
  It says that the door PIN also sits in Beds24 and in the platform's message history (decision 94).
  It gives the guest's rights and a contact. The lead guest confirms that the other guests were
  told (decisions 90 and 94).
- Validation happens on the phone and again on the server.
- **Each guest is saved on the server, encrypted, as soon as it is added** (as a draft), so a reload
  in an in-app browser loses nothing. Guests entered but never confirmed are purged on the normal
  schedule (decision 92).
- Check-in is complete **once the lead guest is confirmed ("Save guest") and the house rules are
  accepted** (decision 81). The door code can then be shown (see 3.4), and the
  guides marked "after check-in" unlock. Guests cannot release access themselves.
- The finished check-in's main action opens the access page ("Door code and how to get in"); "Back
  to your stay" comes second. Once the lead guest's card is saved, "Share with your group" opens the
  phone's share sheet with the check-in link (or copies it), with the warning to share it only with
  people staying in the apartment, because it opens the stay (decision 168).
- **Release access without check-in** (owner button): for a guest who will not or cannot check in
  online. Airbnb requires an alternative way in on request. The stay then behaves as if checked in,
  but without ID data. The action is logged with the time and an optional note.
  - The admin then shows the door code once it is confirmed (or the lockbox code under the usual
    fallback rules), with a ready message in English or Bulgarian. The owner can give the guest a
    way in inside the platform chat, without the link.
  - The owner still has to register the guests. The owner takes the ЕСТИ fields on arrival, as in the interim
    process (decision 91), and enters them in the stay detail (entry method "owner"). That feeds the normal ЕСТИ
    export. Until then the stay shows "ЕСТИ data missing" and is included in the arrival-day ЕСТИ
    reminder (3.3).

**Document scan (MRZ)**

MRZ scanning is committed for v1 (decision 96). The typed form stays as the permanent fallback. A
setting can switch scanning off (`checkin.scan_enabled`).

- A "Scan document" button for each guest opens a **live camera view in the page**, with an on-screen
  guide. The guest holds the code lines (the back of an ID card, or the passport photo page) in the
  guide, and the scanner reads them until a valid read appears. It reads **only the code lines**;
  nothing printed on the document is read (decision 77). A read is accepted only when every check
  digit is valid.
- The camera images are read **on the phone**, never leave it and are never stored. The scanning
  code loads only after the guest taps "Scan document", and it comes from the app's own domain.
- The scan pre-fills the fields, and the guest confirms them. The typed form is always available.
- **When the camera is blocked** (for example in an in-app browser), the guest first sees "open this
  page in your browser to scan", with a one-tap copy of the link, and then the typed form
  (decision 93). Phase 0 decides whether a photo fallback is needed later.
- Rules after a scan:
  - **Bulgarians:** the ЕГН is pre-filled from the ID card or passport. Names must be entered in
    Cyrillic. The app suggests a Cyrillic spelling from the Latin names, but the guest must confirm
    it, because the Latin MRZ is ambiguous (PETAR can be ПЕТЪР).
  - **Foreigners:** names are pre-filled in Latin, and the guest corrects them to the printed
    spelling. The MRZ drops diacritics and hyphens, and writes German umlauts as AE, OE and UE
    (MÜLLER becomes MUELLER), so the form shows a hint. A name that fills its whole MRZ field may be
    cut off, so the app warns.
  - **Date of issue:** the MRZ has none. Where the issuing state's validity rules are known
    (Bulgarian ID cards and passports held by Bulgarian citizens), it is worked out from the MRZ
    expiry date to the same calendar day, only when the check digits pass, and the guest confirms
    it. If two dates fit (around 29 February), the guest picks the one printed on the card.
    Otherwise the guest types it: foreign documents and anything no rule fits. The expiry date is
    used on the phone and not stored ([decision 77](decisions.md#changes-after-the-mrz-spike-2026-12-07)).
  - A sex field of `<` (German ID cards always have it) means the guest is asked for M or F.
  - The century of the birth date comes from the ЕГН for Bulgarians. For others it is guessed, and
    the guest confirms.
  - Kosovo is accepted as `XK` (the MRZ codes `RKS` and `XKK` map to it; what ЕСТИ wants for Kosovo is open, O5). Other special issuing codes (EU laissez-passer, UN documents) are typed in by hand.
- **Limits:** driving licences have no standard MRZ, so they are typed. The document chip (NFC)
  cannot be read from a web page.

### 3.3 ЕСТИ export

- One click in the admin downloads a CSV in the ЕСТИ upload format: semicolons, UTF-8, a header
  row, date-time columns as `DD.MM.YYYY HH:MI` and the birth date as `DD.MM.YYYY`, one row per
  guest, and the row type `NEW`, `UPD` or `DEL`.
- The export contains confirmed guests whose stay has a real apartment and who have not been
  exported yet. "Guests missing" does not block it: the guests already confirmed are exported. Each
  row uses the guest's own arrival and departure dates (decision 81), which default to the stay's.
  Each file is generated when requested and is not stored.
- Per-apartment values come from settings: the ЕСТИ place id, floor (3) and room (A10 or A11).
  Arrival and departure come from the booking and the check-in and check-out times in settings.
- *Assumption:* the average nightly price comes from a per-apartment default in settings, which can
  be overridden per stay. The owner decides the price source before the Beds24 invite code is
  created (question 8). *Assumption:* the tourist-package flag is always "no".
- The ЕСТИ page shows each guest’s masked name, progress and any reason the guest cannot be exported.
  For a guest already entered in the portal, confirm **Registered by hand** before exporting.
- The owner uploads the file in the ЕСТИ portal, then confirms **Mark submitted** in the admin.
  **Undo submission** reopens the same batch in the app. It has no effect on the portal.
- **Corrections:** new dates or corrected guest data give `UPD` rows. A room move gives `DEL` for
  the old place and `NEW` for the new one (*assumption* until ЕСТИ support answers question 24). A
  cancellation or a no-show gives `DEL` rows.
- How ЕСТИ matches `UPD` and `DEL` rows to the original entry is not known (question 3). Until it
  is confirmed (by ЕСТИ support or the phase 0 CSV proof), corrections are listed in the admin as
  **correction due**, and the owner makes them in the ЕСТИ portal and marks them done. Once
  confirmed, the CSV carries them (`esti.corrections_in_csv`). The owner can also store the
  registration id ЕСТИ shows for an entry, in case ЕСТИ matches corrections by its own id.
- **No-shows and early departures:** Beds24 sub-status `noShow` and the admin actions "did not
  arrive" and "left early (date)" produce `DEL` or `UPD` rows, or void rows not yet exported.
- The law asks for register entries "immediately upon accommodation". *Assumption:* the owner
  uploads on the arrival day, once the guests have arrived (for example in the evening). At 20:00
  Sofia time on the arrival day (`esti.reminder_time`), or at the stay's check-in time if that is
  earlier (decision 126), the owner is reminded of any stay whose
  guests are not yet in a submitted batch, including stays that show "guests missing" and released
  stays with no guests entered. A guest who joins later gets a separate seven-day reminder window. ЕСТИ
  night counts also feed the municipal tourist tax (Local Taxes Act, 2022 text), so accuracy
  matters.
- **Later:** automatic submission through RegiX. That needs an application to МИДТ (formerly МЕУ)
  with the company's ЕИК, and then one OID and one client certificate **per apartment**. No fixed IP
  address is needed (МИДТ's answer of 2026-12-03 (see docs/regix/README.md)). The application pack is in [regix/](regix/README.md). The app's
  registration seam is built so that RegiX can replace the CSV.

### 3.4 Door codes (SwitchBot)

Each apartment door has a SwitchBot Lock, Keypad and Hub. The owner's judgment is that this
personal use is within SwitchBot's API terms (the terms forbid commercial use; see the
[research note](research/esti-switchbot.md)).

| Access point | Method | What the guest gets |
|---|---|---|
| A10 apartment door | Provider code (SwitchBot) | A unique code for the stay |
| A11 apartment door | Provider code (SwitchBot) | A unique code for the stay |
| Building entrance | A touchscreen intercom with one fixed code for all guests (decision 166); shown after check-in, never after check-out | The code from settings, with text and photos |
| Lockbox | Static code | **Fallback only**, shown from the arrival day to a guest who completed check-in or was released |

The three methods are **provider code** (created through an API), **static code** (typed in by the
owner) and **instructions** (no code, only text and photos). Entrance and lockbox instructions are
text kept on the access point in settings, so they work before the guidebook exists. Each access point has a `show_from`
value of `always`, `after_check_in` or `arrival_day`. **Directions and entrance instructions use
`always`**: they show from the first visit, before check-in (decision 97). Any code on an access
point, like the door code, shows only after check-in.

Rules:
- **One unique PIN per stay.** SwitchBot allows 6 to 12 digits; the length is a setting.
- **When it is created:** 48 hours before arrival, or when check-in completes if that is earlier.
- **Validity:** the code is time-limited, from check-in time on the arrival day to check-out time
  on the departure day. It expires by itself at the end time. A code created after its start time
  (late booking, check-in on the arrival day) starts at the next full minute instead.
- **Confirmation:** after creating a code, the app reads the keypad's key list. Only a code found
  there counts as confirmed. A listed code is very likely, but not certainly, accepted at the door
  (research reports listed codes the keypad rejected), so the access page also has a "Code not
  working?" button (below).
- **When it is shown:** as soon as check-in is complete (the lead guest's own details and the
  house-rules acceptance are enough, decision 81) **and** the code is confirmed. There is no
  arrival-day gate, so the guest can save it on the phone and use it without mobile data. Before
  confirmation the guest sees "your code is being prepared". The access page also suggests saving
  the code (screenshot or "Add to Home Screen"), because some in-app browsers may not keep pages
  offline.
- **Also sent in the platform chat:** once check-in is complete and the code is confirmed, the app
  sends the code in the platform chat automatically. P0.2 tests the mechanism: the Beds24 message
  API, or an info item plus an Auto Action (which fires once per booking). A changed code goes by
  the owner's ready message. The PIN therefore also sits in Beds24 and in the platform's message
  history, and the privacy notice says so (decision 94).
- **"New door code"** (owner, stay detail): creates a new PIN, revokes the old one and sends the new
  code as above. It is logged. It is the answer to a leaked guest link, because "Replace link" alone
  leaves the old code working until check-out (decision 98).
- **Early check-in and late check-out are on request** in the chat. If the owner agrees, they change
  the stay's check-in or check-out time override, and the app recreates the code for the new window,
  keeping the PIN where the keypad allows it (decision 100).
- **Reconciler:** every few minutes, and right after a check-in, the app compares the codes that
  should exist with what each keypad reports. It creates missing codes, marks present ones as
  confirmed and removes codes that are no longer wanted.
- **Removal is unreliable.** SwitchBot often reports a delete as done while the code stays on the
  keypad. The end time limits how long an unwanted code works, but it does **not** protect a later
  guest whose stay falls inside the old window (a cancelled or moved stay whose nights are sold
  again). So the app tries a few times, then marks the code **revoke unverified** and alerts the
  owner to delete it in the SwitchBot app; the alert is urgent if the old window overlaps another
  stay on that door, and then repeats every `alerts.repeat_minutes` until resolved.
- **Only its own codes:** app codes are named after the stay with a fixed prefix. The reconciler
  never touches codes the owner made in the SwitchBot app.
- **Follows the real apartment:** a stay with no apartment yet (Booking.com room 761531) gets no
  code and no lockbox code, and the owner is alerted at once. The guest sees "we are confirming your
  apartment; the host will message you", before and on the arrival day (decision 82). A room move
  creates a code on the new door.
- **Changes from Beds24:** SwitchBot cannot edit a code, so new dates or a room move need a new
  code. The app keeps the same PIN where the keypad allows it. If a guest who has already seen the
  code gets a new PIN, the owner is alerted with a ready message for the platform chat, and the
  access page shows "your code has changed" the next time it is opened online. A cancellation
  revokes the code. An extension is a date change of the existing Beds24 booking (owner routine);
  a follow-on booking as a separate booking is not supported (decision 95).
- **Protected codes:** if the guest saw the code on the access page or received it in the booking chat and the stay is near, nothing is revoked
  automatically, neither the code nor the guest link. The owner gets an urgent alert and decides.
  *Assumption:* "near" means from check-in time − 48 hours until check-out
  (`access.protect_hours`). If a held code's window overlaps another stay on the same door, the
  alert repeats every `alerts.repeat_minutes` until the owner resolves it. Acknowledging does not
  stop it.
- **Failures:**
  - A code still unconfirmed alerts the owner at the later of 24 hours before arrival
    (`access.alert_hours`; arrival means the check-in time) and 15 minutes after it was first created
    (`access.late_alert_minutes`, *assumption*). So a code created less than 24 hours before arrival
    alerts 15 minutes after creation. Urgent alerts about a guest's way in repeat until acknowledged
    (3.8).
  - On the arrival day, a stay without a confirmed code shows the lockbox code and its instructions
    to a guest who completed check-in or was released, and the owner is alerted.
  - **"Code not working?"**: from the arrival day, inside the code window, the access page has a
    button that reveals the lockbox code and its instructions, sends the owner an urgent alert and
    is logged. The same screen shows the owner's night contact number (`contact.emergency_phone`).
    The number is saved on the phone with the access page, so it shows without a connection;
    revealing the lockbox code still needs one (decision 80). Under the night contact, here and
    before a code shows, the emergency number 112 is offered as a secondary call link; the report
    page (3.6) shows it too (decision 168).
  - A SwitchBot hub or keypad that is offline raises an urgent alert. A daily check alerts the
    owner (email) about a low lock or keypad battery before an arrival.
- **Lockbox:** every guest who sees the lockbox code knows it afterwards. After the check-out of
  any stay where the lockbox code was shown, the admin lists "change the lockbox code".
- The guest gets a code only. There is no remote-unlock button.

### 3.5 Guidebook

- English and Bulgarian only (decision 86). Each block holds both languages; a missing translation
  falls back to the other language.
- **Blocks:** text, steps with a photo, short video, checklist, info card with a copy button (for
  example the property address), and link button (for example "Open in Maps").
- **Getting here** appears beside the next step on desktop and directly below it on a phone.
  Guests can copy the local address, open the entrance pin in Google Maps or Apple Maps, and
  choose driving and parking, taxi, public transport or airport directions. Each route is optional
  and parking can have its own pin. The guide continues with the entrance landmark, steps and photos.
  The assigned apartment supplies the floor. Access keeps the codes together and shows the final
  turn and a link to the door guide below them when it is visible. The same guides stay in the guidebook.
  Existing access point instructions work with or without these guides.
- **Guides:** shared guides (building, entrance, area) plus notes for each apartment, and check-out
  guides, listed last; the home page links them on the departure day (decision 167). Each guide is
  marked visible **before** or **after** check-in. Apartment notes appear only once the stay has a
  real apartment. The house rules are shown from the same settings text used at check-in.
- The block editor is in the admin. Photos and videos are stored in a Railway bucket in the EU
  region, and thumbnails are made with `sharp` (decision 78). Videos have a poster image the owner
  uploads or picks from a frame.
- **Offline:** the guest app can be installed on the phone ("Add to Home Screen"; a web app
  manifest and Keycard icons, and the installed app opens the guest's own link). After check-in, the guides, photos and
  door code are saved on the phone. Videos load when played. The first visit to the home page after
  check-in saves the whole stay in the page's language: the home, access and report pages and every
  guide the guest may read, also the ones never opened (decision 169).
- **Design:** "Keycard", a quiet boutique-hotel look (decision 48). Limestone and plaster surfaces,
  pine green actions, serif titles over a sans text face, tabs at the bottom edge on a phone, light
  theme only.
- **Guest Wi-Fi** has its own Home card in English and Bulgarian. After check-in or owner release and
  until check-out, a guest can copy or reveal the password for the assigned apartment. A second phone
  can scan a locally generated QR code. The owner can preview the code before saving each apartment
  in Settings. Leave an apartment empty to hide its card. Never put credentials in the invitation.
- **Accessibility:** the guest pages meet WCAG 2.2 AA. They are tested in phase 1 with the phone's
  largest text size and a screen reader, and the door code uses large, high-contrast digits
  (decision 99).

### 3.6 Problem reports

- From arrival day in Sofia until the link expires, a guest with an active confirmed booking can
  send a category and a message. The guest can choose door or access, heating or cooling, water,
  electricity, Wi-Fi, appliance, cleanliness or other. The Wi-Fi card opens the form with Wi-Fi selected.
  Photo attachments are planned separately.
- The owner receives an urgent Telegram and email alert with the category and a link to Problems.
  The guest’s text stays in the app. Reading it is audited. Resolving a report closes its alert and
  the guest sees the updated status. Any resolution note stays private.
- Without a connection, the report waits on the phone and retries when the app is online. A client
  id keeps retries from duplicating the report. The retention setting `retention.problem_days`
  applies to the message and owner note.

### 3.7 Admin

Only the owner can use the admin, and login requires a second factor. Login is Better Auth inside
the app (decision 78): one owner account, passkey first, an authenticator app (TOTP) as backup, and
sign-up closed. Every admin server function and route checks the session. The recovery codes are
kept in the owner's password manager (decision 84).

| Screen | Contents |
|---|---|
| Upcoming stays | Each stay with four statuses, plus a "needs attention" list |
| Stay detail | Guests (ID fields masked; viewing them is logged), house-rules acceptance, code history. Actions: release access (shows the code with a ready message), resend link, replace link, **new door code**, enter or edit guests, did not arrive, left early, check-in and check-out time override (early and late requests), revoke now (held codes), acknowledge an urgent alert, **erase guest data now** (logged, decision 101) |
| Guidebook editor | Guides, blocks, before/after flag, both languages, photo and video upload |
| ЕСТИ export | Rows waiting, download CSV, mark a batch submitted, batch history, corrections due |
| Problem reports | Open and resolved reports, with photo |
| Alerts | Open alerts, resolve |
| Settings | Lockbox code, entrance method, access-point instructions, ЕСТИ id, floor, room and default night price per apartment, check-in and check-out times, link cut-over date, night contact phone, Beds24 and SwitchBot connections, alert channels and repeat interval, house rules (English and Bulgarian, versioned), retention days (ID data 730, cancelled-stay grace period, problem reports 90) |

| Status | Values |
|---|---|
| Link | Not created · written to Beds24 · sent (only once question 14 is answered) · opened by the guest |
| Check-in | Not started · guests missing · complete (lead guest done) · released without check-in |
| Door code | Not due · pending · confirmed · failed (fallback shown) · waiting for an apartment · held · revoke unverified |
| ЕСТИ | Waiting for check-in · data missing (released) · waiting for an apartment · blocked · ready · exported · submitted · correction due |

How the app learns that Beds24 actually **sent** the message is an open question (14). Until it is
answered, the admin shows "written" and "opened", not "sent". "Guests missing" and "waiting for an
apartment" are derived from the stay's data, not stored (see the data model).

The admin header shows when the reconciler and the Beds24 pull last succeeded. It also lists, apart from missing setup, any
automation the owner has paused on purpose: door codes (`DOOR_CODES=off`) and messages sent by the app in the booking chat
(`GUEST_MESSAGES=off`). A paused automation is not an outage and raises no alert; the stay page says so when an action
(for example "Revoke now") has to wait for the pause to end. The owner can set the same two pauses under Settings
(decision 152), and the header says which switch holds each one.

"Needs attention" lists: held codes whose window overlaps another stay (pinned at the top),
unassigned Booking.com stays, "guests missing", unconfirmed, failed or "revoke unverified" codes, near-stay changes
waiting for a decision, links not opened 48 h before arrival (`alerts.link_unopened_hours`), check-ins not complete 24 h
before arrival (`alerts.checkin_missing_hours`), open problem reports, released stays without guests entered, ЕСТИ rows waiting and
corrections due, Beds24 sync errors, an offline SwitchBot hub or keypad, low batteries and a lockbox
code to change.

### 3.8 Alerts to the owner

Urgent alerts go to Telegram **and** email. Everything else goes by email only. An urgent alert that repeats until acknowledged repeats on Telegram, or by email when Telegram is not set up (decision 126).

| Event | Telegram | Email |
|---|---|---|
| Door code unconfirmed at the later of 24 h before arrival and 15 min after it was created, or failed with the lockbox fallback shown | Yes | Yes |
| Guest pressed "Code not working?" | Yes | Yes |
| SwitchBot hub or keypad offline | Yes | Yes |
| New problem report | Yes | Yes |
| Cancellation, date change or room move of a near stay whose code was shown | Yes | Yes |
| A code that should be gone is still on the keypad ("revoke unverified") | If its window overlaps another stay on that door (repeated until resolved) | Yes |
| Booking.com stay left without an apartment | Yes, at once | Yes |
| No door code can be made: check-in or check-out time not set, a stay's check-out not after its check-in, or no free PIN on the keypad (repeated until acknowledged) | Yes | Yes |
| A keypad that holds our codes is missing from SwitchBot's device list | Yes | Yes |
| Check-in not complete on the arrival day, about 3 h before check-in time (`alerts.checkin_missing_urgent_hours`) | Yes | Yes |
| Guest link not written to Beds24 after three tries | If arrival is within 72 h (`alerts.link_failure_urgent_hours`) | Yes |
| A confirmed stay within 72 h of check-in has no guest link written to Beds24 (`link_missing`: the link was not made or its write is failing; not raised during the shadow week, where Beds24 writes are off, or while the link-write alert is open; repeated until acknowledged) | Yes | Yes |
| A confirmed stay within 72 h of check-in whose apartment has no active access point (`no_access_point`; repeated until acknowledged) | Yes | Yes |
| Link not opened 48 h before arrival (`alerts.link_unopened_hours`); for a late booking, 60 min after the link is written | No | Yes |
| Check-in not complete 24 h before arrival (`alerts.checkin_missing_hours`); for a late booking, 60 min after the link is written | No | Yes |
| A guest who has seen the code gets a new PIN (date change or room move) | No (yes if near: see above) | Yes |
| Beds24 sync failing (webhook, pull or token; for the pull, only once no pull has succeeded for 30 minutes); the alert names the cause | Yes, once (decision 126) | Yes |
| **Beds24 token refused** (no bookings come in, no links or door-code messages go out until the token is renewed) | Yes, once | Yes |
| **SwitchBot token refused** (door codes cannot be made, changed or checked; SwitchBot answers the same way once the day's calls are used up) | Yes, once | Yes |
| **Guest names cannot be read** (a recent or upcoming stay has a name that cannot be decrypted, usually a wrong or changed data key) | Yes, once | Yes |
| A booking for a room or property the app does not know | No | Yes |
| A scheduled job has not succeeded for longer than its interval plus `jobs.monitor_grace_minutes` | No | Yes |
| ЕСТИ: at 20:00 on the arrival day (or at check-in time if earlier), guests not in a submitted batch | No | Yes |
| Low lock or keypad battery before an arrival | No | Yes |
| SwitchBot calls above half the daily limit | No | Yes |
| A keypad near its code limit (80%, checked daily) | No | Yes |
| A stay with a shown lockbox code has ended: "change the lockbox code" | No | Yes (provisional, phase 1.1 question 11) |

- **Repeats** come every `alerts.repeat_minutes` (10 to 15), in two modes:
  - Urgent alerts about a guest's way in (code unconfirmed or failed, "Code not working?", and
    check-in missing on the arrival day) repeat on Telegram until the owner taps "acknowledge" or
    the cause is resolved (decision 84).
  - A held code, or a "revoke unverified" code, whose window overlaps another stay repeats until
    it is resolved. Acknowledging does not stop it.
- **Late bookings:** the code alert uses the rule in 3.4. For a stay whose link is written after the
  normal alert point has passed, the "link not opened" and "check-in not complete" alerts fire
  `alerts.late_booking_delay_minutes` (60, *assumption*) after the link is written, instead of at
  once. This is separate from the code alert.
- Alerts never contain guest names, ID data, PINs or the text of a problem report: only the stay's
  short id, apartment, dates, category and a link to the admin. Alerts about a guest who needs help
  link to an admin page with a ready message in English and Bulgarian and, where it applies, a
  one-click "release access".
- If the scheduled jobs stop (a failed deploy, a stuck job), the alerts stop too. Each successful
  run therefore pings an external monitor (for example Healthchecks.io), which tells the owner
  after 20 minutes without a ping (`jobs.monitor_grace_minutes`).

### 3.9 Data protection

- The app collects only the ЕСТИ fields, the house-rules acceptance and the privacy confirmation.
  It stores no document images.
- ID fields and door codes are encrypted by the app, with a key the database does not hold. This
  is the app's own protection, so it does not depend on the host. The key is kept as a Railway
  variable, with a copy in the owner's password manager.
- **Controller:** „Ел енд Ди“ ООД, which holds the Railway, Beds24, Resend and Telegram accounts.
  „Фортунатус“ ЕООД has no access to guest data. The Railway project moves to a workspace held by
  „Ел енд Ди“ if it is not, and „Ел енд Ди“ signs Railway's DPA (decision 90).
- **Where data is:** the database (Railway Postgres) and the file storage (a Railway bucket) are in
  Railway's EU region (decision 78). Whether backups stay in the EU is open (question 30).
  Other processors: Resend (email) and Telegram receive alerts, which carry no personal data
  (3.8); SwitchBot holds the door PINs under stay-named labels; Beds24 holds the booking, the link
  and the door-code message (decision 94).
- **Purge:** ID fields, including the date of issue, are deleted automatically **2 years after
  check-out** (`retention.id_days` = 732, so a 29 February cannot cut it short; provisional, decision 88). The Ministry's order asks for
  at least 2 years, and the owner's question to ЕСТИ support and the accountant (question 7) can
  still change it. Stays and guest counts are kept.
  - **Cancelled and no-show stays:** if nothing was submitted to ЕСТИ (no registration row with
    status `exported`, `submitted` or `done_in_portal`), their ID data is deleted
    after `retention.cancelled_grace_days` (*proposal:* 7), in case the cancellation is undone.
    Otherwise it is kept 2 years from the booked check-out date (decision 102).
  - **Erasure on request:** "Erase guest data now" in the stay detail, logged, plus a short owner
    procedure. During retention only the fields the ЕСТИ register duty requires are kept; the rest
    (problem-report text and photos, house-rules records) is erased (decision 101).
  - Guests entered during check-in but never confirmed are purged on the normal schedule
    (decision 92).
  - **House-rules acceptance** is kept as long as the stay's ID fields (732 days from check-out,
    decision 88), as evidence of what was accepted. "Erase guest data now" clears
    `house_rules_version` and `house_rules_accepted_at` too (decision 101).
- **Audit log:** viewing, entering, editing or exporting ID data, releasing access without
  check-in, replacing a link, creating a new door code, erasing guest data, "code not working"
  presses and changing access settings.
- The scan runs on the phone and has no upload step. The check-in page may contact only the app's
  own server, which the browser enforces through the page's security policy (in place from phase
  1).

## 4. Guest journey

| Stage | Guest sees and does | App does in the background |
|---|---|---|
| 1. Booking confirmed | Gets one Bulgarian and English invitation with a private link in the platform chat | Creates the link and writes `GUESTLINK` to Beds24. Either the app or the configured Beds24 template sends the invitation. |
| 2. Before check-in | Welcome, dates, apartment (if assigned), directions and entrance instructions from the first visit, "before check-in" guides (the area), why registration is legally required, the privacy notice, the check-in form, house rules | Alerts the owner if the link is not opened 48 h before arrival |
| 3. Check-in | Scans or types their own details first, then adds the other guests now or later, accepts the house rules (required), confirms the others were told about the privacy notice, submits | Saves each guest on the server as it is added, encrypts the data, marks check-in complete once the lead guest has submitted, starts code creation if not yet done, prepares ЕСТИ rows. The stay shows "guests missing" until everyone is entered |
| 4. Checked in, before arrival | Door code once confirmed ("being prepared" until then), a hint to save it, "after check-in" guides, option to save to the phone. The code also arrives in the platform chat | The reconciler confirms the code and the app sends it in the chat. The owner is alerted if it is not confirmed 24 h before arrival, or if check-in is still missing 24 h before arrival |
| 5. Arrival day | Entrance instructions and door code. "Code not working?" reveals the lockbox code and shows the night contact number. Otherwise the lockbox code appears only as a fallback, and only to a guest who completed check-in or was released | Urgent alert about 3 h before check-in time if check-in is still missing, repeated until acknowledged. The owner exports ЕСТИ once the guests have arrived and uploads it |
| 6. During the stay | Phase 1: the platform chat. From phase 2: all guides (also offline); from phase 3: problem report | Alerts the owner |
| 7. Check-out day | Until the check-out time, the home's next step is "Check out by HH:MM" (the stay's effective time) with the check-out guides and where to ask about a late check-out or something left behind: the booking chat on Airbnb and Booking.com, otherwise "write to us" through the report page (decision 167). The evening before, a Beds24 Auto Action gives the time and the steps | The code expires at check-out time |
| 8. After the stay | Phase 1: nothing added; the link expires | ID data is purged 2 years after check-out |

The guest pages meet WCAG 2.2 AA (decision 99). Phase 1 adds nothing for stages 6 to 8 (decision 85), except the
departure-day card and the "ask about early check-in or late check-out" line on the home page (decision 167).

Variations:
- **The guest declines online check-in:** the guest says so in the platform chat. The owner taps
  "release access" and sends the door code (or, on the arrival day, the lockbox code under the
  fallback rules) with the ready message in the chat. The guest can also continue at stage 4 in the
  app without ID data. The owner takes the ЕСТИ fields on arrival (decision 91) and enters the guests in the stay detail.
- **Booking.com stay without an apartment:** the guest can see shared guides and check in. The
  door code, the lockbox code and apartment notes wait until the owner places the booking in one
  apartment in Beds24. The guest sees "we are confirming your apartment; the host will message you"
  (decision 82), and the owner is alerted at once.
- **Other guests join later:** the lead guest (or a companion with the link) adds them with their
  own arrival dates. The door code does not wait for them, and the stay shows "guests missing" until
  everyone booked is entered (decision 81).
- **Camera blocked in an in-app browser:** the guest sees "open this page in your browser to scan"
  with a copy-link button, then the typed form (decision 93).
- **Early check-in or late check-out:** requested in the chat. From the arrival day the home page
  says so in a quiet line ("write to us" for a booking without a platform chat). If the owner
  agrees, they change the time override and the code is recreated for the new window (decision
  100), and the departure-day card shows the new time (decision 167).
- **Same-day booking:** bookings close at the cut-off hour set in Beds24 (*proposal:* 12:00), so the
  link message can arrive before the guest does (decision 87).
- **Late booking** (arrival within 48 h): the code is created when check-in completes, or right
  away if the 48-hour point has already passed.
- **Dates or apartment change after the code was shown:** the guest sees "your code has changed" on
  the next online visit, and the owner gets a ready message to send in the chat.
- **Leaked link:** the owner uses "Replace link" and "New door code" (decision 98).
- **No-show:** the owner marks "did not arrive" (or Beds24 sets `noShow`), and ЕСТИ rows are deleted.

## 5. Owner journey

**One-time setup**
1. Beds24: create an API invite code with the agreed scopes (after deciding question 8), add the
   booking webhook with a secret header, and select one delivery method for Confirmed and New
   bookings. See the [runbook](runbook.md#guest-link-delivery). Check that room 761531 is set to "First
   available dependency room".
2. SwitchBot: connect the account, map one keypad to each apartment door, and check that each hub
   is online.
3. Settings: lockbox code, entrance method and instructions, ЕСТИ id and default night price per
   apartment, check-in and check-out times, house rules, retention days, link cut-over date,
   night contact phone, Telegram bot and email.
4. Set up the external job monitor, and keep a copy of the data encryption key and the Better Auth
   recovery codes in a password manager.
5. Write the guidebook content in English and Bulgarian.
6. Add the registration notice to each Airbnb listing's "additional rules".
7. Add the guest-link domain to Booking.com's approved links, and set the same-day cut-off hour in
   Beds24.

**Each stay**

| When | Owner does |
|---|---|
| New booking | Nothing, unless alerted |
| Booking.com stay without an apartment | Place it in one apartment in Beds24 (moving another booking if needed) and set "All except room changes" |
| Link not opened or check-in not done (alert) | Send the ready message in the platform chat, or release access |
| Guest declines online check-in | "Release access" in the stay detail and send the code with the ready message; take the ЕСТИ fields on arrival and enter the guests in the stay detail |
| Code alert (24 h before or on arrival day) | Check the hub and keypad. On the arrival day the guest has the lockbox fallback |
| Code changed after it was shown (alert) | Send the ready message with the new code in the platform chat |
| Urgent alert about a guest's way in | Tap "acknowledge"; the Telegram alert repeats until then |
| Guest asks for early check-in or late check-out | If agreed, change the time override in the stay detail |
| Link may have leaked | "Replace link" and "New door code" |
| Guest asks for erasure of their data | "Erase guest data now" in the stay detail, then follow the erasure procedure |
| Code could not be deleted (alert) | Delete it in the SwitchBot app |
| Arrival day | Once the guests have arrived (for example in the evening), export the ЕСТИ CSV, upload it in the ЕСТИ portal, mark the batch submitted |
| Guest did not arrive or left early | Mark it in the stay detail; the next export (or the corrections list) fixes ЕСТИ |
| Correction due | Make the correction in the ЕСТИ portal and mark it done (until the CSV carries corrections) |
| Problem report | Act on it, then mark it resolved |
| Near stay cancelled, moved or changed after its code was shown | Decide in the admin whether to revoke the old code and link |
| Lockbox code was shown | Change the lockbox code after check-out and update it in settings |
| After the stay | Nothing. Codes expire and the purge runs by itself |

## 6. Booking-platform rules

Airbnb's policy for reservations booked on or after **20 November 2026** (help article 4169) limits
what a host may ask of a guest. Every v1 booking falls under it. Booking.com's and Vrbo's rules have
not been checked, so v1 applies the **strictest (Airbnb) rules to every platform**.

| Topic | What v1 does | Policy basis |
|---|---|---|
| Personal data | Asks only for the ЕСТИ fields | Personal data may be requested only where the law requires it |
| Disclosure | Each Airbnb listing's "additional rules" says that registration is required by Bulgarian law | Hosts must disclose it, and Airbnb may ask for evidence: Tourism Act Art. 116 with the Minister of Tourism's order on the register content (question 26), and Foreigners Act Art. 28(4) for foreign guests. Since 01.10.2025 Art. 116(5) lists names, identifier, document type, number and date of issue for Bulgarian, EU/EEA, Swiss and OECD guests ([research](research/esti-2026-update.md)); the order is the evidence for the other fields |
| Door code after check-in | Allowed, with the owner's "release access" button. After a release the owner can give the code in the platform chat | Registration elsewhere may be a condition of entry only for a legal requirement, and an alternative way in must be offered on request |
| House rules | Acceptance is required to submit check-in (decision 89) | **Risk accepted:** house rules are not a legal requirement, so this can conflict with Airbnb's rule that only legally required steps may be a condition of entry. The owner's release access is the alternative way in |
| Email and phone | Not asked | Not required by law |
| Surveys, ratings, review requests | None in the app | No surveys or review requests on a separate website |
| Guides and problem reports | Offered | Optional apps that help during the stay are allowed |
| Link message | Neutral wording: what the link is for, the legal reason, and that another way exists on request. The link is on a domain added to Booking.com's approved links (decision 79). The door code is also sent in the chat after check-in (decision 94) | Same as above |

## 7. Non-goals

**Beds24 does these, not the app:** bookings, availability, prices and channel sync (Airbnb,
Booking.com, Vrbo); delivery to platform inboxes through the message API or Auto Actions; the calendar and the
arrivals and departures dashboard; basic housekeeping; and allocating Booking.com bookings to A10
or A11 (virtual room 761531), with the owner handling exceptions.

| Later (a seam exists or it is easy to add) | Not planned |
|---|---|
| Automatic ЕСТИ submission through RegiX | Booking, price or channel management (Beds24 does this) |
| SaaS: organizations, roles, plans, billing | Guest messaging (Beds24 does this) |
| Other lock brands | Guest payments, tourist tax collection, upsells |
| Dark theme | Ratings, surveys, review gating (Airbnb forbids off-platform surveys) |
| | Staff or cleaner door codes |
| | Languages other than English and Bulgarian |
| | A PMS other than Beds24 |
| | Countries other than Bulgaria |
| | Native mobile apps |
| | A shared link per apartment |
| | A stay split across both apartments (handled by hand) |

## 8. Success criteria

1. **The whole path works.** The first 10 real stays, across both apartments and every connected
   channel, complete link, check-in, confirmed door code and ЕСТИ export without the owner fixing
   anything by hand. The planned manual steps (ЕСТИ upload, manual corrections in the portal while
   the CSV does not carry them, placing an unassigned Booking.com stay) do not count.
2. **No silent lockout.** No guest reaches the arrival day without a way in that the owner knows
   about: every door-code failure, unopened link or missing check-in raised an alert at least 24
   hours before arrival (or at once for a late booking), or the guest had the lockbox fallback.
3. **No wrong code.** No guest ever sees a code for another stay or for the wrong apartment,
   including after Booking.com reassignments and room moves. Every code that could not be deleted
   while another stay used that door was reported to the owner.
4. **ЕСТИ on time.** Every checked-in guest is in an uploaded ЕСТИ batch by the end of the arrival
   day. Every change, cancellation or no-show after upload is corrected (in a correction batch, or
   in the portal while corrections are manual).
5. **Privacy holds.** No document image is stored or uploaded, ID fields (including the date of
   issue) are encrypted, alerts carry no personal data, and the purge job deletes ID data once the
   retention setting (2 years from check-out) passes.
6. **Offline works.** After check-in, the door code and guides open on the phone in airplane mode,
   in the phone's main browser and in the installed app. In-app browsers are checked in phase 0.
7. **The scanner works.** MRZ scanning is committed for v1 (decision 96), and the typed form stays as
   the permanent fallback. *Assumption (proposed bar):* on the owner's phone, at least 8 of 10 scans
   of the test documents give a valid read on the first or second try. The spike worked on the
   owner's iPhone on 2026-12-07; the formal count was not recorded. Since 2026-12-09 the scorecard (`pnpm scorecard`) shows the
   share of guests entered by scan, typed or entered by the owner, and `pnpm bench:mrz` measures the read rate on public
   specimen documents (the app's own reader in headless Chromium; CI fails below 22 of 24 reads). The first-or-second-try bar
   on the owner's phone is not measurable from the database, because scan attempts are not stored.
   The scorecard also counts completed check-ins by the page language stored with them (English,
   Bulgarian, not recorded; decision 168).
8. **The guest pages are accessible.** They meet WCAG 2.2 AA, tested in phase 1 with the largest text
   size and a screen reader (decision 99).

The delivery order is in the [roadmap](roadmap.md): phase 0 proof tests (SwitchBot keypad, Beds24
API, the MRZ scanner on the owner's phone, the app on Railway (P0.4), ЕСТИ CSV proof), phase 1
check-in, ЕСТИ export, door codes and link delivery, phase 2 guidebook, phase 3 problem reports and hardening.

## 9. Open questions

| # | Question | Who answers | Affects |
|---|---|---|---|
| 1 | How are children registered in ЕСТИ (own row, fields, no document)? | Owner asks ЕСТИ support | Check-in form rules |
| 2 | Partly answered: since 01.10.2025 Art. 116(5) lists names, identifier, document type, number and date of issue for Bulgarian, EU/EEA, Swiss and OECD guests. Still open: which of the other fields the upload format asks for (father's name, sex, citizenship) are legally required | Owner asks ЕСТИ support | Which fields the form may ask |
| 3 | ~~Are the Vrbo registration numbers the ЕСТИ place ids?~~ Answered 2026-11-24: ЕСТИ's „Идентификатор“ is A10 СФ-3РФ-1Ц9-А0, A11 СФ-3РШ-1Ц9-А0 (DIGIT 3, not the letter З Vrbo shows). Still open: what exactly is `AccomodationRegisterUin`: does the host choose it, and are `UPD` and `DEL` rows matched by it or by an id ЕСТИ assigns? | Owner asks ЕСТИ support; phase 0 CSV proof | ЕСТИ settings, export rows, corrections |
| 4 | Does ЕСТИ accept Latin names for Bulgarians, or diacritics for foreigners? How should Kosovo, EU laissez-passer and residence permits be coded? | Owner asks ЕСТИ support | Name and document rules |
| 5 | Is an upload on the arrival day acceptable, given that the law says "immediately"? | Owner asks ЕСТИ support | Owner routine |
| 6 | ~~Does RegiX need a fixed IP address?~~ Answered 2026-12-03 by МИДТ: no | — | — |
| 7 | How long must guest ID data be kept? Provisional answer: 2 years from check-out (decision 88; the Ministry's order asks for at least 2 years). Open: does ЕСТИ's own record cover the duty? | Owner asks ЕСТИ support (O5) and the accountant (O7) | Retention setting (`retention.id_days`) |
| 8 | Where should the average nightly price for ЕСТИ come from: a per-apartment default in settings (current assumption) or the Beds24 booking price ÷ nights? The Beds24 price probably needs the `bookings-financial` scope. Scopes are fixed per invite code, so a wrong choice costs a new invite code and a token swap | Owner decides **before** creating the invite code | Beds24 scopes, ЕСТИ export |
| 9 | Does the Beds24 API work during the trial? Does writing info items need `bookings-personal` write access? | Phase 0 test | Link delivery |
| 10 | What does the real webhook payload contain (personal fields), how are retries spaced, and what does each call cost in credits? Does `modifiedFrom` return cancelled or past bookings? | Phase 0 test | Booking sync |
| 11 | Does a date change keep the same booking id on every channel? Does a Booking.com change re-run room assignment? Is 761531 really set to "first available"? | Phase 0 test | Door code follows the real room |
| 12 | Can one Booking.com reservation cover both apartments, and how does it then appear in Beds24? | Phase 0 test | One stay = one apartment |
| 13 | Is Vrbo connected by API (with messaging) or by calendar only? Vrbo messaging may also not work right after booking | Owner and Beds24 support | Link delivery for Vrbo |
| 14 | Can the app see that the Auto Action actually sent the link? | Phase 0 test | "Sent" status |
| 15 | Does the SwitchBot key list reliably show time-limited codes, and does a listed code always open the door? Do the create and delete results arrive in the EU region? Does the keypad accept a start time in the past, or a second code with a PIN that is still listed? Do expired codes disappear by themselves, how many codes fit on one keypad, and does deleting in the SwitchBot app work when the API delete does not? | Phase 0 hardware test | Code confirmation, PIN reuse, cleanup |
| 16 | How is the building entrance opened? What does the lockbox hold (keys for both apartments, the entrance)? | Owner | Access points, fallback text |
| 17 | Does the live camera scanner work inside the Airbnb and Booking.com in-app browsers, and with the page's security policy? It worked on the owner's iPhone in a normal browser; the in-app browsers are not tested. If the camera is blocked, the guest gets the "open in your browser" hint (decision 93) | Phase 0 MRZ test | Whether a photo fallback is needed |
| 18 | ~~Is Cloudflare Access MFA available on the free Zero Trust plan?~~ No longer relevant: admin login is Better Auth on Railway (decision 78) | — | — |
| 19 | What do Booking.com and Vrbo allow hosts to ask of guests? | Later research | Whether the Airbnb rules must apply everywhere |
| 20 | Check-in and check-out times, PIN length, link grace period, protection window for shown codes, default ЕСТИ night price, the same-day cut-off hour (*proposal:* 12:00), the alert repeat interval (10 to 15 minutes) and the cancelled-stay grace period (*proposal:* 7 days). Retention is answered provisionally (decision 88) | Owner | Settings defaults |
| 21 | Does Beds24 status `new` mean a booked stay? Which status do real Airbnb, Booking.com and Vrbo imports carry? | Phase 0 test, first real bookings | Link creation (`new` is treated as booked until answered) |
| 22 | Does a booking held in virtual room 761531 block A10 and A11 on Airbnb and Vrbo? | Beds24 support, phase 0 test | Overbooking risk |
| 23 | What does an Auto Action do when it is switched on for bookings that already meet its conditions? | Phase 0 test | Cut-over |
| 24 | Is a room move after upload an `UPD`, or a `DEL` plus a `NEW`? Is one upload file per place required? | Owner asks ЕСТИ support | Correction rows |
| 25 | Does the ЕСТИ entry also satisfy the duty to notify МВР within 3 days when housing a foreigner (Foreigners Act Art. 28(3))? | Owner asks ЕСТИ support | Owner routine |
| 26 | What does the Minister of Tourism's order on the register content (Tourism Act Art. 116(1)) require? It is the evidence for Airbnb that the fields are legally required | Owner obtains it from ЕСТИ support | Listing notice, form fields |
| 27 | ~~Must house-rules acceptance block submitting check-in?~~ Answered 2026-12-07: yes, it blocks (decision 89). Risk accepted: Airbnb allows conditions of entry only where the law requires them; release access is the alternative way in | — | — |
| 28 | Should the urgent "hub offline" alert also cover a Beds24 outage (the brief calls Beds24 the hub)? | Owner | Alerts |
| 29 | Does a saved guest page work offline inside the Airbnb and Booking.com in-app browsers, and in Safari after more than 7 days without a visit (WebKit may clear site storage; not in the research notes)? | Phase 0 P0.4 check 10 | Offline promise |
| 30 | Do backups of the EU-region Railway database stay in the EU? | Railway support | Privacy notice, data protection (decisions 78 and 90) |
| 31 | Does the door-code message go through the Beds24 message API, or an info item plus an Auto Action (which fires once per booking)? | Phase 0 test (P0.2) | Code in the platform chat (decision 94) |
| 32 | Does a link on the property's own domain arrive and open in a real Booking.com message once the domain is on the approved-links list? The Booking.com block is known from channel-manager help pages, not from a Booking.com page | Owner, with a real Booking.com booking | Phase 1 go-live condition (decision 79) |
| 33 | What does the MRZ expiry field hold on Bulgarian ID cards without an end date (issued to people of 58 and over until 16.06.2024), and do they scan at all? | A real card | Date of issue from the expiry (decision 77) |

Owner actions that this spec depends on: email ЕСТИ support (questions 1–6 and 24–26), ask the
accountant (question 7), decide the price source (question 8) and the open owner question (28), add
the registration notice to each Airbnb listing, add the guest-link domain to Booking.com's approved
links, get Beds24 support to end the trial,
create the Beds24 API invite code (after question 8), and apply for RegiX later. The full owner
list is in the [roadmap](roadmap.md).
