# Beds24 API V2 as booking source for the guest app (2026-11-22)

Scope: owner's own account, property 369898, rooms 761494 (A10), 761495 (A11), virtual 761531 (qty 2, depends on A10+A11, mapped to Booking.com).
Extends `beds24-migration.md` section 7 (basics of invite code, scopes list, webhook menu, infoItems, template vars). Does not repeat them.

Method: downloaded the OpenAPI file (byte-identical at both hosts) and the wiki raw wikitext (`?action=raw`). Tags: [C] = stated on the cited primary page. UNCONFIRMED = not stated on a primary page; test on the account. CONFLICT = primary sources disagree.

Source keys:
- SPEC: https://beds24.com/api/v2/apiV2.yaml (Swagger UI https://beds24.com/api/v2/ and https://api.beds24.com/v2/; `info.version` 3.0.0)
- API: https://wiki.beds24.com/index.php/Category:API_V2 (`API_V2.0` redirects here)
- GS: https://wiki.beds24.com/index.php/Guest_Services:_How_to_connect_to_Beds24_using_API_V2
- WH: https://wiki.beds24.com/index.php/Category:Webhooks ; NOTIFY: https://wiki.beds24.com/index.php/Setting/propertiesnotifyurl ; NDATA: https://wiki.beds24.com/index.php/Setting/propertiesnotifydata ; AADATA: https://wiki.beds24.com/index.php/Setting/automailnotifydata ; ACCESS: https://wiki.beds24.com/index.php/Property_Access
- CL: https://wiki.beds24.com/index.php/API_V2.0_changelog ; SRC: https://wiki.beds24.com/index.php/API_V2.0_apisourceids
- AA: https://wiki.beds24.com/index.php/Auto_Actions ; TV: https://wiki.beds24.com/index.php/Template_Variables ; MSG: https://wiki.beds24.com/index.php/Messages
- VR: https://wiki.beds24.com/index.php/Combine_individual_rooms_into_a_roomtype ; ASSIGN: https://wiki.beds24.com/index.php/Setting/roomsassignbookingsto ; DEP: https://wiki.beds24.com/index.php/Category:Room_Linking_and_Dependencies
- BCOM: https://wiki.beds24.com/index.php/Booking.com:_Synchronise_bookings_prices_availability ; ABNB: https://wiki.beds24.com/index.php/Airbnb_Mapping ; VRBO: https://wiki.beds24.com/index.php/VRBO_Setup ; ACU: https://wiki.beds24.com/index.php/Setting/automailbookingfieldsetname
- QA: https://wiki.beds24.com/index.php/Questions_and_Answers

## 1. Auth
- Flow [C API, GS, SPEC]: create an invite code in the UI at SETTINGS > MARKETPLACE > API (direct link https://beds24.com/control3.php?pagetype=apiv2). Choose scopes, the "linked properties" option and an optional IP whitelist. Then call `GET /authentication/setup` with header `code: <invite>` (optional header `deviceName`). The response is `{token, expiresIn, refreshToken}`. Later calls send header `token: <token>`. To get a new token, call `GET /authentication/token` with header `refreshToken`. `DELETE /authentication/token` revokes a refresh token. `GET /authentication/details` returns the token's scopes, expiry, whitelist and the caller IP (useful as a health check).
  - Resolves the GET/POST conflict noted in migration notes: it is GET (SPEC, GS curl example, API step 2). The "POST" in the API FAQ is a wiki typo.
- Lifetimes [C API FAQ]: invite code 24 h. Refresh token lives as long as it is used and expires after 30 days unused. An access token from a refresh token lasts 24 h. A long-life token is **read-only** and expires after 90 days unused, so it cannot write infoItems. Tokens are 152-172 chars.
  - The expiresIn conflict is resolved to 24 h. GS shows `"expiresIn": 86400`. The 3600 in SPEC and the API example is only an example value. Rule: honour `expiresIn` from the response. Fetching a token costs credits, so cache it [C API Best Practices].
- Scope syntax [C API]: `read:`, `write:` and `all:` (all = read/update/create/delete) per scope. Scopes cannot be changed later; a new invite code is needed [C API FAQ].
  - App needs: `bookings` read+write (POST infoItems), `bookings-personal` read (guest name/phone/email, `includeGuests`, `/bookings/messages`), optional `properties` read (room list; write only if setting the webhook via API). Skip `bookings-financial`, `inventory` and `accounts`.
  - UNCONFIRMED: whether writing infoItems needs `write:bookings-personal` (infoItems are not listed as personal). Test it; if it fails, add write to bookings-personal.
- `organization` header: only for integration partners. Do not send it for the owner's own account [C SPEC securitySchemes].
- IP whitelist: optional [C API]. A non-whitelisted IP gives error 1000 [C API FAQ]. Cloudflare Workers have no fixed egress IP, so leave the whitelist empty (inference).
- Trial: "Signing up for the free trial opens a fully functional account", 14 days, then it converts to a regular account while the balance is positive [C QA "Free Trial"]. This upgrades the trial length in migration notes from snippet-only to [C]. "API V2 access is available on every Beds24 account"; if the API menu is missing, ask support [C API FAQ]. No page explicitly says "API works on trial", so treat it as very likely but verify by generating the invite code now. There is **no sandbox** [C API FAQ], so the live account is the test environment.

## 2. Reading bookings: GET /bookings
- Base URL: `https://beds24.com/api/v2` (GS examples) and `https://api.beds24.com/v2` (Swagger host). SPEC `servers: /v2`.
- Defaults [C SPEC]: "By default only upcoming bookings will be returned". Default `status` = confirmed, request, new, black, inquiry, so **cancelled is excluded unless you ask for it** (`status` is an array param).
- Filters [C SPEC]:
  - `filter` = arrivals | departures | new (created in the last 24 h) | current. These return only confirmed/new/request, with dates in property time zone.
  - `propertyId[]`, `roomId[]`, `id[]`, `masterId[]`, `apiReference[]`, `channel` (enum e.g. `airbnb`, `booking`, `vrbo`, `direct`).
  - `arrival` / `arrivalFrom` / `arrivalTo`, `departure*` (YYYY-MM-DD).
  - `bookingTimeFrom/To` (UTC datetime).
  - `modifiedFrom/To` (YYYY-MM-DDTHH:MM:SS; new bookings have modified = created time; time zone not stated, UNCONFIRMED).
  - `searchString` (guest name, email, apiref, booking id).
  - `includeInvoiceItems`, `includeInfoItems`, `includeGuests` (needs bookings-personal), `includeBookingGroup`, `page`.
- UNCONFIRMED: whether `modifiedFrom` lifts the "upcoming only" default. For reconciliation, also pass `departureFrom` (e.g. yesterday) and list all statuses including `cancelled`.
- Pagination [C API FAQ, SPEC]: about 100 bookings per page. The response has `pages.nextPageExists` and `pages.nextPageLink`.
- Booking fields [C SPEC `booking` + `newBooking`]:
  - Identity and placement: `id`, `propertyId`, `roomId`, `unitId`, `roomQty`, `masterId`, `bookingGroup{master,ids}`.
  - Status: `status`, `subStatus`, `statusCode`.
  - Stay: `arrival`, `departure`, `numAdult`, `numChild`, `arrivalTime`.
  - Guest: `title`, `firstName`, `lastName`, `email`, `phone`, `mobile`, address fields, `country`/`country2`, `lang`.
  - Notes and flags: `comments`, `notes`, `message`, `custom1..10`, `flagColor`, `flagText`.
  - Channel: `channel`, `apiSourceId`, `apiSource` (e.g. "Airbnb.com"), `apiReference` (max 100), `reference`, `referer`.
  - Booking behaviour: `allowChannelUpdate` (none|all|allExceptRoomChange), `allowAutoAction`, `allowCancellation`.
  - Times: `bookingTime`, `modifiedTime`, `cancelTime`.
  - Money: `price`, `deposit`, `tax`, `commission`, `rateDescription`.
  - Sub-items: `invoiceItems[]`, `infoItems[]` (`id`, `code`, `text`, `createTime`).
  - Guest name fields are personal data and need `bookings-personal` [C API "Subcategory scopes"].
  - `guests[]` (via `includeGuests`) is marked "Coming soon" in SPEC, but CL 2022-11-22 renamed its `name` to `lastName`, so it exists in some form. Rely on the top-level `firstName`/`lastName` instead.
- OTA code: `apiReference` = the booking number at the originating channel (template var `[APIREF]` = "the booking number at the originating channel" [C TV]). apiSourceId values [C SRC]: 0 direct, 19 Booking.com (`booking`), 46 Airbnb XML/API (`airbnb`), 10 Airbnb iCal, 30 Homeaway/Vrbo XML (`vrbo`), 40 Homeaway iCal, 14 Expedia.
- Rate limit [C API FAQ, SPEC headers]:
  - Default 100 credits per 5 min **per account**, shared by all tokens. The cost of each request is dynamic.
  - Over the limit you get 429 / "Usage limit exceeded in last 5 minutes". 200 credits per 5 min costs EUR 10/month via support.
  - Header names CONFLICT: SPEC says `X-FiveMinCreditLimit`, `X-FiveMinCreditLimit-Remaining`, `X-FiveMinCreditLimit-ResetsIn`, `X-RequestCost`; the wiki says `x-five-min-limit-remaining`, `x-five-min-limit-resets-in`, `x-request-cost`. Log whichever appears.
  - Per-endpoint costs are not published (UNCONFIRMED). Use webhooks instead of frequent polling [C API Best Practices].
- POST limits: about 1 MB and 10000 top-level items per request [C API FAQ].

## 3. Booking webhooks
- Where [C ACCESS, WH, NOTIFY]: SETTINGS > PROPERTIES > ACCESS > Booking Webhook, set **per property**.
  - Several URLs are allowed (one per line). Template variables are allowed in the URL (e.g. `?property=[PROPERTYID]`).
  - Custom headers are allowed. Optional data: CVC/card token, only over https.
  - The same settings can be written through `POST /properties` → `webhooks{version: one|twoNoPersonalData|twoWithPersonalData, url, additionalData: none|CVC|token|CVCAndToken, customHeader: "name: value" (one header per line)}` [C SPEC property schema].
- Versions [C WH, NOTIFY]:
  - V1 = GET `?bookid=..&status=new|modify|cancel|message`. The status is unreliable: the first call may say modify or cancel instead of new.
  - V2 = POST with a JSON body in API V2 format. "Personal information" was added to V2 webhooks on 2024-05-28 [C CL]. Choose `twoWithPersonalData` to get guest names.
- Payload [C SPEC "Webhooks - bookings", marked **Alpha**]: `{timeStamp, booking{...full booking incl. id, roomId, unitId, status, subStatus, arrival, departure, numAdult, numChild, channel, apiSourceId, apiSource, apiReference, bookingTime, modifiedTime, cancelTime, price...}, infoItems[], invoiceItems[], messages[], retries}`. So it carries **the full booking, not just an id**, plus info items and messages.
  - The SPEC payload schema lists no firstName/lastName/email even though CL says personal data was added. Exact personal fields are UNCONFIRMED; capture a real payload.
- Triggers:
  - "new bookings and significant booking changes such as date changes and cancellations"; not every guest-detail change; inventory/price changes go to the separate inventory webhook [C API FAQ].
  - Also "a guest message from OTA" [C NOTIFY]. There is no separate message webhook; message activity rides on the booking webhook [C API FAQ].
  - Bookings changed **via API** trigger webhooks only with `actions.allowWebhooks=true`, and only for status/arrival/departure/roomId/unitId/roomQty changes [C SPEC bookingActions]. So the app writing an infoItem will **not** echo a webhook back (inference from that text).
- Security: **no signature/HMAC is documented** in SPEC or the wiki (searched). Available controls are custom header(s), a secret query param in the URL, and https. Body data and template variables are sent only over https [C NDATA, AADATA].
- Delivery [C WH, NOTIFY]:
  - Asynchronous, average delay about 1 min, "not an instant notification".
  - Answer HTTP 200. No response or HTTP >=400 → "retried after a delay". The retry count and schedule are not documented; the payload has a `retries` counter.
- Alternative or backstop: an Auto Action "Webhook"/"API" action can POST when its trigger conditions match. If its body field is left empty, it sends the booking as V2 JSON (needs webhook V2 enabled for the property and https) [C AA, AADATA].

## 4. Virtual room 761531 and Booking.com
- Beds24's recipe for "individual rooms sold as a room type on Booking.com" [C VR]:
  - Virtual room: Quantity = number of real rooms; Requires Availability in = A10, A11; Combination Logic = Sum of all bookings; **Assign Bookings to = First Available Dependency Room**.
  - Real rooms keep the defaults (Assign Bookings to = This Room, no dependencies).
  - API equivalent: `room.dependencies.assignBookingsTo.type = firstAvailableDependencyRoom` [C SPEC].
- Effect [C VR, ASSIGN]: "Bookings for the virtual room are placed into one of the real rooms" (first available, in list order). In the API the booking's `roomId` is then **761494 or 761495**, not 761531 (inference from "placed into").
  - Exception: if a multi-night stay would need a room change, the booking is still accepted but "will stay in the virtual room and requires manual assignment". The API then shows `roomId` 761531 plus a `unitId`.
  - If Assign Bookings to = This Room (the default), every Booking.com booking stays on 761531. Check the current setting in SETTINGS > PROPERTIES > ROOMS > DEPENDENCIES (or `GET /properties?roomId=761531`).
- Optional "Include bookings from" on the virtual room only mirrors bookings as a "shadow" copy, not a new booking [C DEP]. It breaks unit allocation in the virtual room [C VR].
- Manual moves: a room/unit change keeps the same booking `id` and changes `roomId`/`unitId` and `modifiedTime`. roomId/unitId changes are "availability" changes, so a webhook fires (inference from the allowWebhooks text, which describes API edits).
  - When a room has been changed by hand, set the booking's "Allow Channel Modifications" = "All except room changes" so a later Booking.com update does not move it back [C BCOM]. API: `allowChannelUpdate=allExceptRoomChange`; Auto Action value 2 [C ACU]. "No" means all later changes must be managed manually [C BCOM].
  - UNCONFIRMED: whether a Booking.com modification of an auto-assigned booking re-runs the first-available assignment.
- Dependencies can only assign into rooms of the same property as the mapped room [C BCOM]. OK here, since all three rooms are in 369898.
- Manually added bookings must go into real rooms, never the virtual one [C VR].

## 5. Writing the guest link back
- Add: `POST /bookings` body `[{"id": <bookingId>, "infoItems": [{"code": "GUESTLINK", "text": "https://..."}]}]`. Update: include the info item `id` with the new `text`. Delete: send only the info item `id` [C SPEC examples, API "Subitems"].
  - The response is an array in request order: `{success, new, modified, errors, warnings, info}`. The new info item id is in `new`.
  - `success:false` does not mean nothing changed [C API].
- Template: `[BOOKINGINFOCODETEXT:GUESTLINK]` = "the most recent Text value of the specified Booking Info Code" [C TV]. Duplicates do not break the template (latest wins), but update by id to keep the Info tab clean.
  - The AA wiki uses the same form, e.g. `[BOOKINGINFOCODETEXT:LOCKSTATE_PIN]`, `[BOOKINGINFOCODETEXT:NUKI_PIN]` [C AA], so uppercase with underscores is a safe code format.
  - `[BOOKINGINFOCODEDATE:code]` gives the date [C TV].
  - Max length of info item text and whether codes are case-sensitive: UNCONFIRMED.
- Fallback field: `custom1..10` (max 1000 chars) is writable [C SPEC]. Info codes are better because Auto Actions can filter on them.

## 6. Auto Actions gated on the info item
- Yes. Trigger tab → "Info Codes" can include or exclude bookings by code: "Any Booking Info Code", "All Booking Info Codes", "Exclude Booking Info Code" [C AA].
  - The AA page's own example "Send Remotelock/Nuki PIN, TTLOCK or Chekin Link 2 days before Check-in" uses Info Code = LOCKSTATE_PIN|NUKI_PIN|CHEKIN_URL as the gate and `[BOOKINGINFOCODETEXT:...]` in the text [C AA]. This is exactly the pattern needed.
  - Info codes can also be added or removed by Auto Actions to "sequence" actions [C AA].
- Suggested setup: Trigger Event = Booking, Trigger Time = Immediate, window up to check-out; Booking Status = Confirmed; Any Booking Info Code = GUESTLINK. Messaging: Send Message = "Booking API/Smart Email"; put the text in the **Plain text** box (used for channel Message API); put the email version in the HTML box [C AA].
- Behaviour [C AA]:
  - Batched and not real time; no exact clock time; up to 1000 bookings tested per cycle.
  - Emails/messages fire once per booking even with "Allow repeats".
  - The booking's "Allow Auto Actions" must be on (`allowAutoAction`).
- Channel messaging [C AA, MSG]:
  - Message API covers Booking.com, Airbnb, Expedia and the Vrbo group (Abritel, FewoDirekt, Stayz).
  - If the booking holds a real email, the message goes by email. If only a masked email exists, it goes through channel messaging "if possible", else to the booking email.
  - Vrbo: HTML is stripped, and messaging may not be enabled right after booking, so booking-time messages "should be setup to fall back to an email message" [C VRBO].
  - iCal-connected channels give no guest name/email [C https://wiki.beds24.com/index.php/Channel_Manager_Capabilities].
- Policy cross-reference (not re-researched): the Airbnb rules for bookings from 2026-11-20 limit off-site data collection unless the law requires it. Check the link's wording and purpose against the existing Airbnb-policy notes.

## 7. Cancellations and date changes
- Status enum [C SPEC]: confirmed, request, new, cancelled, black, inquiry. subStatus: actionRequired, allotment, cancelledByGuest, cancelledByHost, noShow, waitlist, walkin, none, nonPayment. A cancellation sets `status=cancelled` and `cancelTime`, and bumps `modifiedTime` (`cancelTime` field [C SPEC]; bump inferred from "modified datetime").
- Remember that cancelled is not in the GET default statuses (section 2).
- Channel imports [C https://wiki.beds24.com/index.php/Channel_Manager_Capabilities, BCOM, ABNB]:
  - Booking.com and Airbnb API import new bookings, modifications and cancellations. Importing modifications/cancellations can be disabled per booking.
  - Booking.com imports only confirmed bookings; requests arrive once confirmed [C BCOM].
  - Airbnb inquiries become `inquiry` bookings and requests become `request`; the status changes automatically when confirmed [C ABNB].
  - Booking.com guest date changes are not inventory-checked by Booking.com and can overbook; control this via Extranet modification rules [C BCOM].
  - Vrbo: a cancel set in Beds24 is sent as cancelled-by-guest unless the host substatus is chosen; never delete Vrbo bookings [C VRBO].
- Date changes keep the same booking `id`, update `arrival`/`departure`/`modifiedTime`, and fire the booking webhook ("date changes" [C API FAQ]). The same-id behaviour is UNCONFIRMED per channel, so verify with a test modification.
- V1 webhook status values (new/modify/cancel/message) are explicitly unreliable [C NOTIFY]. Always read `status` from the payload or GET.

## Design implications for the app
1. Ingest with V2 webhook `twoWithPersonalData` to `https://<app>/api/beds24/webhook`, with a custom header carrying a long random secret (no HMAC exists). Return 200 fast, enqueue, and dedupe on `(booking.id, booking.modifiedTime)`. Because the payload is "Alpha", optionally re-read `GET /bookings?id=X&includeInfoItems=true`.
2. Reconcile with a cron, since webhooks are async, retried and not guaranteed: `GET /bookings?propertyId=369898&modifiedFrom=<cursor - overlap>&departureFrom=<yesterday>&status=confirmed&status=new&status=request&status=cancelled&includeInfoItems=true`. This also keeps the refresh token alive (30-day idle expiry).
3. Room map: 761494→A10, 761495→A11, 761531→"unassigned" (alert owner to assign; do not issue a door code until roomId is real).
4. Generate a link only for `status=confirmed` (skip inquiry/request/black). Write `GUESTLINK` once and update by stored infoItem id. A cancelled or moved booking means revoking or reissuing the code and link.
5. Message delivery stays in Beds24 Auto Actions gated on `GUESTLINK`. This avoids needing `POST /bookings/messages` (which works only for OTA bookings [C API]).

## Open questions to test on the account (no sandbox)
- Invite code works on trial; exact scope checkboxes in the UI; whether infoItem write needs bookings-personal write.
- Current "Assign Bookings to" on 761531; what roomId a Booking.com test booking gets; what happens on a Booking.com modification after a manual move.
- Real V2 webhook body (personal fields present?), retry cadence, header names for credits, credit cost of GET /bookings and POST infoItems.
- Whether `modifiedFrom` returns past/cancelled bookings without date/status params; `modifiedFrom` time zone.
