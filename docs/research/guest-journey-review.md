# Review: the guest journey, end to end (2026-12-07)

This note walks the guest's path from booking to after the stay as the docs describe it on 2026-12-07,
after [decision 77](../decisions.md#changes-after-the-mrz-spike-2026-12-07) (strip-only scanner) and
[decision 78](../decisions.md#hosting-change-2026-12-07) (Railway). It lists what is missing or wrong, the
decisions the owner has to make (G1–G26), and the doc fixes that need no decision.

How it was made:
- Five reviewers read all the docs and the MRZ spike, each from one angle:
  - a German couple on Airbnb, arriving at 23:30;
  - a Bulgarian family of four on Booking.com, booked 2 days ahead, with no apartment assigned for a few hours;
  - edge cases;
  - law and platform rules;
  - stale or contradicting text.
- Twelve checkers then tried to disprove every finding: they reopened each cited line and searched the docs for
  places that already handle the point.
- Result: 107 findings went in. 29 were duplicates and 2 were disproved, which left **76: 5 high, 34 medium and
  37 low.** None is a blocker after checking.
- A last check read this note against the docs:
  - It corrected 3 claims.
  - It added 12 items: the interim process, early arrival, a dead phone, accessibility, heating and safety
    information, house-rule topics, requests and items left behind, both apartments booked by one group, a
    booker who is not the lead guest, erasure on request, and when cancelled stays are purged.
  - One more item, the clock changes, was dropped: they are already a phase 1 test (roadmap.md:268).

Marks follow the [README conventions](../README.md#conventions). Outside facts that were checked are marked
**[checked]**; facts found only in vendor or forum pages are marked **[vendor]**.

## 1. The journey, stage by stage

Each stage gives the plan as the docs have it now, then what is missing. The stage numbers are those of
[product-spec section 4](../product-spec.md#4-guest-journey).

### Today's guests: the interim process (live since 2026-12-01)

**Plan** ([roadmap](../roadmap.md#interim-process-from-1-dec-2026-until-phase-1-is-live)):
- A Beds24 Auto Action sends the arrival instructions and the lockbox code in the platform chat.
- A second Auto Action, 72 h before arrival, asks for each guest's ЕСТИ fields as text in the chat.
- The owner registers the guests in ЕСТИ on the arrival day.

**Missing.**
- The arrival message cannot say how to open the building entrance yet (G1).
- The ID request's notice text is not checked (G14).
- **A booking made less than 72 h ahead** may never get the ID request: whether a time-based Auto Action fires
  for a booking that is already inside its window is untested. The owner then has to ask by hand. → G14.
- **Stays that straddle the cut-over.** A guest whose 72 h request went out before the cut-over sends their data
  in the chat. They are then asked again in the app, and the app could export `NEW` rows for people the owner
  already registered by hand. Pick a cut-over arrival date at least 3 days after the interim request is switched
  off, or mark such stays "registered by hand". → G14.
- **Information for a winter arrival.** The interim message carries only directions and Wi-Fi. Missing:
  - how the heating works;
  - the emergency number (112);
  - where the fire extinguisher is, and the way out of the building.

  Bookings started in December. → section 5.

### Stage 1. Booking confirmed: the link arrives

**Plan.** The app reads the booking from Beds24 and creates a link. The link is written into the booking as
`GUESTLINK`, and a Beds24 Auto Action sends it in the platform chat in neutral wording.

**Missing.**
- **High: Booking.com may drop the link.** Booking.com blocks links in host messages unless their domain is on
  the property's approved list (Extranet → Messaging preferences → Security settings) **[vendor]**. The docs
  never mention this, so every Booking.com guest could get a message with no working link. Vrbo delivery is also
  untested (spec question 13). → G2.
- The guest-link domain is not chosen. Nothing in the first message or on the first page tells a first-time
  guest that a link asking for ID data is genuine. Cues that would help:
  - the property and host name;
  - the booking dates;
  - a line saying the page never asks for payment.

  → G2.
- The message itself (English and Bulgarian, neutral wording, what the link gives, and that another way
  exists) is not drafted. Which language a guest gets is not defined. → G9.
- Same-day bookings have no rule. The owner alert fires 1 h after the link is written, and Beds24 Auto Actions
  run in batches, so the link can arrive after the guest does. → G10.

### Stage 2. Before check-in

**Plan.** The page shows:
- a welcome, the dates and the apartment (if assigned);
- the "before check-in" guides;
- why registration is required by law;
- the privacy notice, the form and the house rules.

**Missing.**
- **The privacy notice is stale.** It names Cloudflare as the hosting processor and Cloudflare's EU jurisdiction
  (product-spec.md:149-153, :406-408). Now it must name:
  - Railway, a US company hosting in the EU region; Railway's data processing agreement (DPA) exists and
    includes the EU standard contractual clauses (SCCs) **[checked]**;
  - the other processors: Resend, Telegram, SwitchBot and Beds24;
  - the backup window.

  It also gives one legal basis for everything. House-rules acceptance, the audit log and problem reports need
  their own purpose, basis and retention. It does not say which of the two companies is the controller. → G13.
- The page does not tell the guest, in plain words, that another way in exists on request. Airbnb's policy
  requires that the alternative exists; saying so on the page is the cheap way to prove it is offered.
- Nothing says which language the page starts in (browser language: Bulgarian if `bg`, otherwise English).
- When the guest sees how to get into the building is not set. That text holds no personal data, so it could
  show before check-in. → G21.
- **Accessibility of the guest pages** is only a test item (roadmap.md:322), not a requirement. Points to cover:
  - text size and zoom;
  - screen-reader labels on the scanner and the form;
  - large, high-contrast digits for the door code;
  - plain words for older and non-native readers.

  The "warm paper tones" design (spec 3.5) must still pass contrast checks. → G23.
- **Common guest questions have no answer text.** Two of them:
  - the lead guest can be someone other than the person who booked;
  - whether anything is paid on arrival (tourist tax), even though the app takes no payments.

### Stage 3. Check-in

**Plan.** The lead guest enters every guest, typed or scanned (MRZ strip only). The scan pre-fills the fields
and the guest confirms them. For Bulgarian cards and passports the date of issue is worked out from the expiry
date. The guest accepts the house rules, confirms the others were told about the privacy notice, and submits.

**Missing.**
- **High: the date of issue has no home.** The spec asks for it and says it is kept in the app's register
  (product-spec.md:140). The data model, the required-fields table, the purge rules and the tests have no
  place for it. → G6.
- **The party must be complete before submitting.** A lead guest who lacks a companion's document cannot
  submit, and so sees no code. Nobody can be added after submitting, and every guest gets the booking's dates
  (a guest who joins for the last night only is not handled). → G4.
- **Form data lives in memory only.** A reload wipes all the guests entered so far. Things that cause one:
  - a camera-permission prompt;
  - switching apps;
  - low memory in an in-app browser.

  → G15.
- **The camera may be blocked inside the Airbnb and Booking.com in-app browsers.** On iOS this depends on the
  iOS version and the host app **[checked: WebKit bug reports; the two apps themselves are not tested]**. What the
  guest gets instead is not decided. Roadmap P0.3 still tests the old still-photo flow. → G16.
- **Document details the form does not cover yet:**
  - **German ID cards** always have `<` in the sex field (PAuswG §5(4)) **[checked]**. The spec says "some
    German ID cards".
  - **German umlauts** are written AE/OE/UE in the MRZ (MÜLLER → MUELLER) **[checked: secondary sources]**.
    The spec says the MRZ "drops" diacritics. The correct-it-to-print step exists; a hint and a test specimen
    are missing.
  - **Documents that print no date of issue:** the guest has nothing to type. → ЕСТИ question (section 4).
  - **A child with no document:** registration is unconfirmed (spec question 1). The form can at least:
    - take the date of birth and sex from the ЕГН;
    - offer "same as the lead guest's first name" for a child's father's name;
    - accept an unknown ЕГН with a warning.
  - **Bulgarian cards with no end date (holders 58 and over):** they may not scan at all
    ([bg-document-validity.md](bg-document-validity.md#4-open-points), open point 1). The guest then needs a
    clear "type it from the card" path.
- **EU guests' "administrative identifier"** (the personal number some EU cards carry) is named in the law
  ([esti-2026-update.md](esti-2026-update.md)), but there is no optional field for it. What counts as the
  identifier is unconfirmed.
- **The data model has three citizenship groups;** the spec needs four. OECD citizens also need the date of
  issue.
- **House-rules acceptance:** whether it blocks submitting is still open (spec question 27). House rules are not
  required by law, so making them a condition of the code would not fit Airbnb's policy. → G12.
- **Copy not written yet:**
  - a short "why we ask" line at the form;
  - "the picture never leaves your phone" at the scan button;
  - Bulgarian text for the scanner (the spike is English-only and developer-worded);
  - what to do after two failed scans;
  - the head-count mismatch warning.

**Checked and fine:**
- Gating the door code on online check-in fits Airbnb's help article 4169. Registration that the law requires
  may be a condition of keyless entry, if another way in is given on request, and the release-access button
  provides it **[checked]**.
- One open point remains: it is not shown that the law requires registration *before* arrival (spec questions
  5 and 26, owner action O5). → G4 keeps the gate.

### Stage 4. Checked in, before arrival

**Plan.** The door code shows once check-in is complete and the code is confirmed on the keypad. The guest is
told to save it. The "after check-in" guides unlock.

**Missing.**
- The guest is not told when the code becomes ready. With no email or phone, the only signal is reopening the
  link. Nothing says whether the page refreshes itself.
- Nothing says that the code works only from the check-in time on the arrival day. A guest who checks in three
  weeks early gets the code within minutes (it is created at check-in, spec 3.4), but the page does not say it
  will not open the door until then.
- **A code saved inside an in-app browser may not be there offline later.** The only safeguard is a hint, and
  the phase 0 test has not run yet. → G17.

### Stage 5. Arrival day

**Plan.** The page shows the entrance instructions and the door code. "Code not working?" reveals the lockbox
code and alerts the owner. The lockbox code also shows if the door code is not confirmed.

**Missing.**
- **High: how the guest gets into the building is still unknown** (owner action O18, due 30 Nov). This hits the
  interim arrival message, which is live now. Also missing:
  - the address as the guest types it (Latin script);
  - a map pin;
  - photos of the entrance;
  - the way from the entrance to the apartment: floor 3, lift or stairs, which door.

  → G1.
- **High: a code that fails at night leaves the guest with a network button and the platform chat only.** There
  is no phone number, and where the lockbox is (and what it holds) is undefined. "Code not working?" needs mobile
  data, which may be poor in the stairwell. → G1, G3.
- **High: a Booking.com stay still without an apartment on the arrival day has no defined screen.** Showing the
  lockbox code helps only if the lockbox holds keys for both apartments. → G5.
- **Parking and where to stop to unload** are not mentioned anywhere. → G1.
- **A guest who has not checked in has no self-service way in.** At night they depend on the owner waking up.
  → G4.
- **Same-day check-ins see the lockbox code during the minutes the door code takes to confirm.** That also
  creates a "change the lockbox code" chore. A short grace period before the lockbox shows would avoid it.
- **A guest at the door before the check-in time** sees a code that does not work yet. They are not told the
  start time, and the help button is hidden.
- **Early arrival, luggage and late departure have no rule.** A guest landing at 07:00 is common with airport
  arrivals. Nothing says what the page or the owner tells them, or whether the owner can move the code's start
  (the stay detail has a check-in time override, spec 3.7). → G24.
- **A dead or missing phone.** Everything assumes a charged smartphone. The arrival message could suggest
  writing the code down and charging the phone. For a dead phone at the door, the lockbox, not the phone, is the
  answer, which needs G1 and G3.
- **Urgent alerts about the guest's way in fire once, to one person.** These are: code not working, code
  unconfirmed and check-in missing. Only the alerts about held and "revoke unverified" codes repeat until
  resolved (spec 3.4, 3.8). There is no acknowledgement and no second person. If the phone holding the admin
  passkey is lost, there is no recovery path. → G7.
- **The keypad itself is not explained** (wake it, type the PIN, confirm). Times are not labelled as Sofia time.

### Stage 6. During the stay

**Plan.** All guides (also offline) and problem reports.

**Missing.**
- In phase 1, stages 6 to 8 are empty. The guidebook ships in phase 2 and problem reports in phase 3. Until then
  the `GUESTLINK` message carries directions and Wi-Fi. Nothing tells a guest with a problem to use the platform
  chat. → G8.
- **An extension booked as a second Beds24 booking** becomes a new stay, with:
  - its own link and its own ЕСТИ `NEW` row;
  - a new code that starts at the check-in time, while the old one ends at the check-out time, which leaves a gap
    on the changeover day.

  Airbnb and Booking.com normally change the same booking, so this mostly concerns direct or manual
  extensions. → G18.
- **"Replace link" does not change the door code,** so the code from a leaked link keeps working until
  check-out. → G22.
- **Stay content.** The guides have no planned blocks for:
  - heating and air conditioning;
  - emergency numbers (112 and the owner);
  - safety: the fire extinguisher, the way out.

  The house rules have no required topics: quiet hours in a residential block, smoking, pets, parties.
- **Problem reports have no "request" category** (towels, a cot, cleaning during the stay).
- **Both apartments booked by one group** (two separate bookings) means two links and two lead guests. Nobody
  says who enters whom. A person who moves between the apartments could be entered twice in ЕСТИ.

### Stage 7. Check-out

**Plan.** A check-out checklist; the code expires at the check-out time.

**Missing.**
- The checklist has no content.
- What the door does at departure is undefined: does it lock itself, does the guest lock it, and what about the
  keys and the building door. This matters for a guest leaving at 06:00 when nobody is awake. → G8.
- The lockbox-code change has no deadline tied to the next arrival. Nothing checks that the setting matches the
  box.

### Stage 8. After the stay

**Plan.** A short thank-you, then the link expires.

**Missing.**
- Two pages have no wording: the after-check-out page and the expired-link page. The thank-you must not read
  as a review request ([decision 11](../decisions.md)).
- Decision 50 (decisions.md:110) opens problem reports "during the stay". Spec 3.6 (product-spec.md:322-324)
  opens them "from the arrival day until the link expires". So whether a report can be made between check-out
  and link expiry is unclear.
- **Items left behind** have no route once the link expires. The check-out text could say "message us in the
  platform chat".
- There is no public privacy page with a contact and the supervisory authority for a guest whose link has
  expired.
- **No route for a request to erase data before the retention ends.** The guest has no login, and the ID data
  is encrypted per stay. → G25.
- **No purge clock for cancelled and no-show stays.** Retention counts from check-out, and a cancelled stay has
  none. → G26.

## 2. Decisions for the owner

Ordered by how much they protect a guest at the door. Each has a recommendation.

**Status, 2026-12-07:** the owner went through all of them the same day:
- G2–G18 and G20–G26 are decided; the answers are in the last column.
- G1 is partly answered: the entrance is still unknown (a smart intercom code or a key in a lockbox).
- G19 waits for ЕСТИ's answer (O5).
- G12 goes against the recommendation: house-rules acceptance blocks submitting, with the Airbnb risk accepted
  and noted.
- G14 replaces the interim chat request with collecting the details on arrival.
- G17 sends the door code in the chat automatically.

| # | Decision | Options | Recommendation |
|---|---|---|---|
| G1 | **Facts about the building (O18):** how the building entrance opens, where the lockbox is and what it holds, and parking | Owner answers | **Owner, 2026-12-07: not known yet.** Two candidates: a code generated for the building's smart intercom, or an entrance key in a lockbox. The app is not blocked, because the entrance is already a configurable access point (spec 3.4: instructions, static code or provider code). Still open: the intercom's brand, who manages it and whether it can make per-guest codes through an API (that would be a second code provider). If it is a key in a lockbox, every guest learns that lockbox's code, so it must not be the fallback lockbox that holds the apartment keys |
| G2 | **Guest-link domain and Booking.com's approved links** | (a) a property-branded domain, approved in the Booking.com extranet and tested with a real booking before cut-over; (b) the company's domain; (c) Railway's default domain | **Decided 2026-12-07: (a).** A property-branded domain (the name is still to choose; part of O15). Adding it to Booking.com's approved links and testing with a real Booking.com booking is a go-live condition for phase 1 |
| G3 | **Night contact** when the code fails | (a) a phone or WhatsApp number in the app and first message; (b) only on the "Code not working?" screen, kept offline; (c) platform chat only | **Decided 2026-12-07: (b).** The number (a settings value) shows only on the "Code not working?" screen and is kept on the phone, so it shows without data. Revealing the lockbox code still needs a connection |
| G4 | **Check-in gate:** what a guest can do when the party is incomplete or check-in is not done | (a) as today: the whole party, owner release only; (b) submit those present and add the rest later through the link, with a per-guest arrival date; (c) also let the guest release access themselves on the arrival day (one tap, logged, urgent alert) | **Decided 2026-12-07:** the door code shows once **at least the lead guest's own details** are submitted (and the code is confirmed). The other guests can be added later through the link, each with their own arrival date. Until everyone booked is entered, the stay shows "guests missing" and is in the 20:00 ЕСТИ reminder. No guest self-release: a guest who will not check in online at all still goes through the owner's release access (the Airbnb alternative) |
| G5 | **Unassigned Booking.com stay on the arrival day** | (a) show the lockbox code (only if the lockbox holds keys for both apartments); (b) "we are confirming your apartment; the host will message you" plus an urgent alert; (c) nothing | **Decided 2026-12-07: (b).** Before the arrival day too, the page says the apartment is being confirmed rather than "code being prepared" |
| G6 | **Date of issue** | (a) store it encrypted with the guest, purge it with the rest, show it in the admin register; (b) use it at check-in only; (c) do not ask until ЕСТИ has a field | **Decided 2026-12-07: (a).** It is stored in the guest's encrypted ID fields, purged with them, and shown in the admin register. The data model, the required-fields table (with the OECD group) and the tests get it |
| G7 | **Urgent alert escalation** | (a) a second trusted person in the Telegram group; (b) repeat every 10–15 min until acknowledged; (c) accept the risk | **Decided 2026-12-07: (b).** Urgent alerts about a guest's way in repeat on Telegram every 10–15 min (a setting) until the owner taps "acknowledge". Better Auth recovery codes go into the password manager |
| G8 | **Check-out and stages 6–8 in phase 1** | (a) a check-out text in settings (English and Bulgarian), shown on the departure day, plus a fixed "Problem? Message the host in the platform chat" line; (b) check-out steps in the `GUESTLINK` message; (c) wait for phase 2. And: does the door lock itself? | **Decided 2026-12-07: (c).** Phase 1 adds nothing for stages 6–8. Until phase 2, the `GUESTLINK` message carries the directions and Wi-Fi as the roadmap already plans, and the platform chat covers the rest. Still open for the phase 2 content: whether the door locks itself at departure |
| G9 | **Languages** | (a) English and Bulgarian; one message, Bulgarian then English; (b) separate Auto Actions per guest language; (c) add a third language (for example German) | **Decided 2026-12-07: (a).** One link message in both languages, Bulgarian first. The page opens in Bulgarian when the browser language is `bg`, otherwise in English, with a switch. A third language is added later only if the bookings show a need |
| G10 | **Same-day bookings** | (a) close same-day bookings after a cut-off hour (for example 12:00) on all channels; (b) accept them, with an immediate urgent alert for arrivals within N hours; (c) a longer minimum notice | **Decided 2026-12-07: (a).** The owner sets a same-day cut-off in Beds24 for all channels. *Proposal:* 12:00 Sofia time |
| G11 | **Provisional retention for go-live** | (a) 2 years from check-out, as the research suggests ([esti-2026-update.md](esti-2026-update.md)), and ask ЕСТИ support whether the ЕСТИ record is enough; (b) short retention, only with written confirmation; (c) wait for the accountant (O7) | **Decided 2026-12-07: (a).** 2 years from check-out, provisional. The O5 e-mail asks whether ЕСТИ's own record covers the duty, and the accountant (O7) can still change it. This meets the go-live condition on retention |
| G12 | **House-rules acceptance** (spec question 27) | (a) record it, block nothing; (b) block submitting but not the code; (c) block both | **Decided 2026-12-07: (b).** Check-in cannot be submitted without accepting the house rules, so the door code waits for it too. **Risk accepted:** house rules are not a legal requirement, so this can conflict with Airbnb's policy on conditions of entry. Mitigations: the text matches the house rules in each listing, so the guest only confirms what they already accepted on the platform; and the owner's release access stays the alternative way in. Answers spec question 27 |
| G13 | **Controller and processors** | (a) the operator „Ел енд Ди“ ООД holds the Railway, Resend and Beds24 accounts, and the developer has no data access; (b) the developer holds them, with an Art. 28 processor clause; (c) split | **Decided 2026-12-07: (a).** „Ел енд Ди“ ООД is the controller and holds the accounts; „Фортунатус“ ЕООД has no access to guest data. To do: the Railway project now sits in the KODES workspace, so check whose it is and move the project to a workspace held by „Ел енд Ди“ if needed; sign Railway's DPA as „Ел енд Ди“; ask Railway whether backups of an EU-region database stay in the EU |
| G14 | **Interim ID request in the chat** (live now) | (a) ask in the chat with a short notice: who, why, that the recipient is ЕСТИ, and that another way exists; (b) only at the door; (c) a temporary web form | **Decided 2026-12-07: (b).** The interim process stops asking for ID data in the chat. The owner (or someone on site) takes the ЕСТИ fields when the guests arrive. This also removes the late-booking and cut-over problems of the 72 h request |
| G15 | **Unfinished check-in survives a reload** | (a) no, add a "do not leave this page" hint; (b) a draft in the browser's tab storage with names and citizenship only, cleared on submit; (c) save each guest to the server as it is added | **Decided 2026-12-07: (c).** Each guest is saved, encrypted, on the server as soon as it is added. This fits G4 (the lead guest first, the others later). Guests entered but never completed are purged on the normal schedule |
| G16 | **Camera blocked in an in-app browser** | (a) typed form only; (b) a "take a photo" button using the phone's camera app, read on the phone; (c) an "open in your browser" hint first, then (a) | **Decided 2026-12-07: (c).** First an "open this page in your browser to scan" hint with a one-tap copy of the link, then the typed form. The P0.3 in-app browser test decides whether a photo fallback is needed later |
| G17 | **Door code also in the chat** | (a) yes, automatically after check-in; (b) only through the owner's ready message; (c) never | **Decided 2026-12-07: (a).** Once the code is confirmed (and check-in is done), it goes to the guest in the platform chat through Beds24. Which mechanism is open: the Beds24 message API, or an info item plus an Auto Action (P0.2 tests both; Auto Actions fire only once per booking). A changed code still goes by the owner's ready message. Consequences: the PIN also sits in Beds24 and in the platform's message history, so the privacy notice and spec 3.9 must say so. The PIN is unique per stay and expires at check-out |
| G18 | **Extensions booked as a second booking** | (a) keep extensions on the same Beds24 booking (owner routine); (b) the app joins back-to-back stays on the same door; (c) the owner sends the new code by hand | **Decided 2026-12-07: (a).** Owner routine: an extension always changes the dates of the existing Beds24 booking. The app then treats it as a date change (a new code end, an ЕСТИ `UPD`) |
| G19 | **When to upload ЕСТИ** | (a) an "I have arrived" tap on the guest page; (b) upload at check-in and correct later; (c) the 20:00 reminder only | **Deferred 2026-12-07** until ЕСТИ answers O5; then (a) |
| G20 | **Is MRZ scanning committed for v1?** | (a) yes: record the P0.3 result and drop the "cut MRZ first" rule; (b) keep the rule until the in-app browser test | **Decided 2026-12-07: (a).** The scanner is committed for v1, the "cut MRZ first" rule is dropped, and the typed form stays as the permanent fallback. The P0.3 result is in [phase-0-results.md](phase-0-results.md) |
| G21 | **When the building-entrance text shows** | (a) with the door code, after check-in; (b) from the arrival day; (c) before check-in too | **Decided 2026-12-07: (c).** Directions and entrance instructions show from the first visit, before check-in. Any entrance code, like the door code, shows only after check-in |
| G22 | **"New code" action** after a leaked link or a lost phone | (a) add it, reusing the room-move logic; (b) the owner deletes the code in the SwitchBot app | **Decided 2026-12-07: (a).** A "new door code" action in the stay detail creates a new PIN, revokes the old one (with the usual "revoke unverified" checks) and sends the new code in the chat as in G17. It is logged |
| G23 | **Accessibility target for the guest pages** | (a) WCAG 2.2 AA, tested with the phone's largest text size and a screen reader, with large door-code digits; (b) best effort; (c) later | **Decided 2026-12-07: (a).** The guest pages meet WCAG 2.2 AA. They are tested in phase 1 with the phone's largest text size and a screen reader, and the door code uses large, high-contrast digits. Whether the European Accessibility Act applies is not checked |
| G24 | **Early arrival, luggage, late departure** | (a) not offered: a fixed line on the page and in the message; (b) on request in the chat, and the owner moves the code start in the stay detail; (c) a paid or free early check-in option in the listing | **Decided 2026-12-07: (b).** The page and the message say "early check-in or late check-out: ask in the chat". If the owner agrees, they change the stay's check-in or check-out time override in the admin. SwitchBot cannot edit a code, so the app recreates it for the new window, keeping the same PIN where the keypad allows; a changed PIN follows the usual "your code has changed" path |
| G25 | **Erasure on request before retention ends** | (a) an admin action "erase guest data now", logged, with a short owner procedure; (b) manual database work; (c) refuse while the legal retention runs | **Decided 2026-12-07: (a).** An "erase guest data now" action in the stay detail, logged, plus a short owner procedure. During retention the owner keeps only the fields the ЕСТИ register duty requires, and erases the rest: problem-report text and photos, and house-rules records |
| G26 | **Purge clock for cancelled and no-show stays** | (a) from the booked check-out date; (b) from the cancellation date; (c) immediately, if no ЕСТИ row was submitted | **Decided 2026-12-07:** if nothing was submitted to ЕСТИ for the stay, its ID data is deleted after a short grace period, in case the cancellation is undone (*proposal:* 7 days, a setting). Otherwise it is kept 2 years from the booked check-out date |

## 3. Doc fixes that need no decision

- **Cloudflare leftovers:**
  - product-spec.md:337-342 (admin login), :149-153 and :406-408 (privacy), :544 ("Workers spike");
  - roadmap.md:21, 118, 146, 164, 248, 303, 321, 400;
  - data-model.md: header, conventions, `r2_key`, the D1 notes at :274-284;
  - architecture.md:104, 148, 529-537;
  - README.md:31 and :64.

  Decision rows 49, 52–57, 61 and 74 should be marked as replaced by decision 78.
- **Scanner text before decision 77:**
  - product-spec.md:171-176 and :195-196: the still photo, the crop frame, and "live scanner later";
  - architecture.md:352-367;
  - roadmap P0.3 (:164-189), step 1.5 (:252) and the open question at :396;
  - decision 34;
  - the non-goals row "Live-camera document scanner";
  - the stale comment at `spikes/mrz-scan/src/reader.js:22` (in git history).
- **Law text:** spec section 6, question 2 and the roadmap row still say the law lists "only counts and dates".
  The 01.10.2025 text replaced that ([esti-2026-update.md](esti-2026-update.md)).
- **Data model:**
  - add the OECD citizenship group (or an `issue_date_required` flag);
  - map the stay states to the admin status words in spec 3.7;
  - add settings keys for the 1-hour late-booking delay (architecture.md:475-476), the 72 h link-failure rule
    and the 20-minute job monitor;
  - add a "waiting for an apartment" ЕСТИ status.
- **Spec wording:** "German ID cards" (not "some"); umlauts become AE/OE/UE.
- **README:** add a 2026-12-07 hosting line. Fill in the missing cells of the bg-document-validity row.

## 4. To add to the ЕСТИ e-mail (O5)

- What to enter as the date of issue when a document prints none.
- How to record sex `X` (some passports), since ЕСТИ takes only M or F.
- Umlauts: MÜLLER or MUELLER?
- What happens to corrections after a month's data locks (7 days after the month ends, per
  [esti-2026-update.md](esti-2026-update.md)).
- Whether the ЕСТИ record covers the provider's own retention duty (G11).
- What the EU "administrative identifier" is in practice, and where it goes.

## 5. Content the owner writes

- **Building and arrival:** the entrance, the lockbox, parking, the address in Latin script with a map pin, and
  the way to the door (G1).
- **Using the keypad:** wake it, type the PIN, confirm. Also: "write the code down, and charge your phone".
- **Early arrival and luggage:** the rule (G24).
- **Heating and air conditioning, emergency numbers (112 and the owner), and safety** (the fire extinguisher,
  the way out). Needed in the interim message now, and in the guides before check-in later.
- **House rules:** quiet hours, smoking, pets, parties.
- **A short FAQ:**
  - the lead guest can be someone other than the booker;
  - nothing is paid on arrival (or what is);
  - "message us in the chat" for anything else.
- **The link message** in Bulgarian and English (G9), and the interim ID request with its notice (G14).
- **Check-out steps** and how the door locks (G8), with a line about items left behind.
- **The pages after check-out and after the link expires,** with no review request.
- **The privacy notice,** rewritten for Railway and with every purpose listed (G13).

## Limits

- Booking.com's approved-links rule comes from channel-manager help pages, not from a Booking.com page.
- Camera use in the Airbnb and Booking.com in-app browsers is untested (phase 0 P0.3, spec question 17).
- Railway's DPA says the main processing is in the US. Whether backups of an EU-region database stay in the EU
  is not confirmed.
