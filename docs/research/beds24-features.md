# Beds24 feature research (2026-11-22)

Method: WebFetch/WebSearch only. Many wiki hits were old revision diffs; pricing mostly not published on Beds24 pages. UNCONFIRMED = no source found.

## 1. Guest portal per booking
- Native PARTIAL. SETTINGS > GUEST MANAGEMENT > GUEST LOGIN ("Allow guest login"=Yes). Guests view booking, message host, cancel (direct bookings only, if allowed). Link via [GUESTLOGIN] / [CANCELURL] / https://my-booking.info. No door code/instructions display or conditional content documented.
- Integrations: Duve (guest app), CozyUp, Guestara, ReceptionGo, Chekin guest app. Prices not listed.
- Src: https://wiki.beds24.com/index.php/Guest_login ; https://wiki.beds24.com/index.php/Template_Variables ; https://beds24.com/marketplace.html

## 2. Digital guidebook
- Native PARTIAL. "Guest Guide" = a Booking Template (SETTINGS > GUEST MANAGEMENT > BOOKING TEMPLATE), with template variables (wifi, access, contacts, area), photos by link (Booking Engine > Pictures), multi-language tabs. Delivered as email attachment via Auto Action; wiki describes no portal/link. Static, not an interactive guidebook.
- Integrations: Touchstay (marketplace, NEW; guidebook with arrival instructions, entry codes, appliances, local tips; price and multilingual UNCONFIRMED on Beds24 page), Chekin guidebooks, Duve (guidebook not mentioned on listing). Hostfully guidebooks / YourWelcome / Enso on Beds24: UNCONFIRMED (not in marketplace fetch).
- Src: https://wiki.beds24.com/index.php/Guest_Guide ; https://beds24.com/en/touchstay

## 3. Online check-in form with ID/OCR
- Native PARTIAL/NO. "Guest Registration Form" is only a printable booking template (print from booking); no online per-guest collection, ID scan documented (wiki page last edited 2020). Custom questions [GUESTCUSTOMQ1-10] exist but no online ID capture confirmed.
- Integrations: Chekin (online check-in, OCR, ID/biometric verification), Duve (online check-in, ID verification), ReceptionGo (remote/kiosk with ID verification).
- Src: https://wiki.beds24.com/index.php/Guest_Registration_Form ; https://chekin.com/en/legal-compliance/bulgaria/ ; https://beds24.com/en/duve

## 4. Police/ESTI reporting (Bulgaria)
- Native NO (no Bulgaria/ESTI feature found). Marketplace police reporting: Feratel Meldeclient, Hostkit (Portugal), Chekin.
- Chekin: Beds24 integration real (API key from Chekin support; Marketplace > Chekin; sends booking no., guest count, rooms, lead guest name+email; returns CHEKIN_URL and CHEKIN_STATUS info items; only new/confirmed bookings; Chekin pricing not on wiki; "Standard Beds24 fees apply"). ESTI: CONFLICT. chekin.com Bulgaria page says automatic filing after check-in, 14-day trial. Chekin support article says Chekin generates ESTI CSV (Bookings > More > Export/Generate ESTI CSV, monthly) which the host uploads manually to ESTI portal. Treat as CSV-export until Chekin confirms. Beds24 not mentioned in the ESTI article. Sync cadence conflict: Chekin help says every 10 min; Beds24 wiki says on create/modify (one older source said daily).
- ChargeAutomation claims direct ESTI submit (no portal); Beds24 integration UNCONFIRMED.
- Src: https://wiki.beds24.com/index.php/CheKin.io ; https://chekin.com/en/legal-compliance/bulgaria/ ; https://support.chekin.com/en/bulgaria-unified-tourist-information-system-esti ; https://chargeautomation.com/guest-compliance/bulgaria-esti-live/

## 5. Smart locks / SwitchBot
- Native YES (via built-in lock integrations): Nuki (needs Nuki Smart Hosting subscription since 2023-09-01, keypad required for PINs, max 100 codes/lock, code per booking "Booking:{id}", NUKI_PIN info item, "Days in Advance" send, removed 1 day after checkout), TTLock (username/password, map lock to room; offline codes can't be updated/deleted), RemoteLock (covers Igloohome, Schlage, Yale, August, Resortlocks; Igloohome PIN is lock-generated; webhook sets CHECKIN info code on first open). Marketplace: Remote Lock, Jervis Systems, ReceptionGo, JobelHome (Loxone), Chekin keyless. Igloohome via Make (older wiki text).
- SwitchBot: NOT FOUND in any Beds24 page or tested partner pages (Chekin, Duve, Enso searches returned nothing). UNCONFIRMED/likely unsupported. Workaround (not Beds24-documented): Beds24 API/webhook/auto-action HTTP POST -> own service -> SwitchBot Open API (keypad passcode creation); SwitchBot API docs: https://github.com/OpenWonderLabs/SwitchBotAPI
- Src: https://wiki.beds24.com/index.php/Nuki.io ; https://beds24.com/en/remote-lock ; https://beds24.com/marketplace.html

## 6. Conditional code release
- Native PARTIAL. Auto Actions can filter by info codes (e.g. CHEKIN_STATUS), invoice balance, booking status, time relative to check-in, so a message with code can be sent only after status condition. Nuki/RemoteLock codes are time-windowed (ACCESS_STARTTIME/ACCESS_ENDTIME, Nuki). Guest Guide/guest login conditional display: not documented. Precise use of CHEKIN_STATUS as a trigger filter is inferred from Auto Action filters list: partly UNCONFIRMED.
- Src: https://wiki.beds24.com/index.php/Auto_Actions ; https://wiki.beds24.com/index.php/CheKin.io

## 7. Automated messages / reviews
- Native YES. SETTINGS > GUEST MANAGEMENT > AUTO ACTIONS. Triggers relative to booking/check-in/check-out with window; Message API for Booking.com, Airbnb, Expedia, VRBO (plain text via channel, HTML via email). Hundreds of variables ([PROPERTYNAME], [GUESTLANGUAGE], per-property templates 1-5, IF logic). Multilingual by separate actions filtered by language (SMS sent in account language). Not real time, batches, no exact clock time. Review requests: Beds24 blog says auto messages can remind guests to review and an "Automated Reviews" feature posts 5-star host review after checkout (Airbnb); exact settings UNCONFIRMED.
- Src: https://wiki.beds24.com/index.php/Auto_Actions ; https://beds24.com/unified-inbox.html ; https://blog.beds24.com/?p=3223

## 8. Feedback / problem reporting / surveys
- Native PARTIAL: guest login messaging (guest -> host, email notification); auto message for private feedback. No survey/issue-ticket feature found.
- Integrations: Duve/CozyUp/Besty AI/HostBuddy (messaging, AI); survey specifics UNCONFIRMED.
- Src: https://wiki.beds24.com/index.php/Guest_login

## 9. House rules / e-signature
- Native NO e-signature found. [PROPERTYHOUSERULES] variable exists for display in templates; no acceptance capture documented (UNCONFIRMED for the rest).
- Integrations: Chekin/Duve likely (not confirmed on Beds24 listings).

## 10. Housekeeping
- Native PARTIAL: dirty/clean room status, dashboard housekeeping module, cleaner sub-account role (forum, not wiki); Auto Action emails to cleaner using template variables (wiki example for cleaner reminders).
- Integrations: Sweeply (two-way room status; basic plan free per wiki "coming soon" page; status verify), Easyical (cleaning schedules, price UNCONFIRMED), Breezeway, Operto, TIDY (iCal/API), ResortCleaning.
- Src: https://forum.beds24.com/viewtopic.php?p=2946 ; https://blog.beds24.com/?p=2652 ; https://beds24.com/en/sweeply ; https://tidy.com/integrations/beds24

## 11. Dashboard / mobile app
- Native YES. Dashboard Arrivals / Departures / Current Guests components with check-in/out; iOS app "Beds24" on App Store (bookings, arrivals/departures, messaging, availability); Android app seen on third-party listings, official Play listing UNCONFIRMED.
- Src: https://apps.apple.com/app/beds24/id1637083171

## 12. Upsells / payments
- Native YES. Upsell Items (max 20/property) on direct booking page and added by staff in booking; invoice items; Stripe incl. auto-charge, refunds. No guest-portal upsell purchase documented; OTA upsells not supported. Integrations: Duve, CozyUp, Besty AI, BnB Genius, Chekin.
- Src: https://wiki.beds24.com/index.php/Stripe

## Top 3 guest app / check-in partners
1. Chekin (https://beds24.com/en/chekin) - online check-in, OCR/ID verify, guest app, guidebook, keyless, compliance, upsells. Bulgaria ESTI: yes per Chekin, but delivery conflicting (auto vs monthly CSV upload). Verify with Chekin before relying.
2. Duve (https://beds24.com/en/duve) - white-label no-download guest app, check-in+ID verification, payments, upsells, digital keys, WhatsApp/SMS. ESTI/Bulgaria: UNCONFIRMED. Price not listed.
3. Touchstay (https://beds24.com/en/touchstay) - guidebook only. ESTI: no (not a compliance tool). Alternative third: CozyUp or ReceptionGo (ID verification, kiosk). Enso, Hostfully, YourWelcome: not found in Beds24 marketplace fetch, UNCONFIRMED.
