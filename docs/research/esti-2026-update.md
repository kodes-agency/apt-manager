# Research: ЕСТИ guest data and machine access, re-checked 2026-11-22

Supersedes parts of [esti-switchbot.md](esti-switchbot.md) Part 1 (§1.3 law summary, §1.4 application steps) and
[mrz-esti.md](mrz-esti.md) §4. Re-checked against live official files and the Държавен вестник text; each
claim is marked confirmed / likely / unconfirmed. Raw evidence (downloads, XSDs, OCR of scans) stayed in the
session scratchpad and is not part of the repo.

## 1. What changed

| Change | Effect | Status | Source |
|---|---|---|---|
| ЗТ чл. 116, ал. 5, т. 1 rewritten by ДВ 52/2025 §52, in force 01.10.2025 | For **BG / EU / EEA / Swiss** guests ЕСТИ must hold: „пълният брой имена и административен идентификатор на физическото лице, посочени в документа за самоличност, вид, номер и **дата на издаване** на документа за самоличност, дата на регистрация и дата на отпътуване“. The old "counts and dates only" reading is obsolete. | confirmed | https://dv.parliament.bg/DVWeb/showMaterialDV.jsp?idMat=235575 ; consolidated https://lex.bg/laws/ldoc/2135845281 |
| ДВ 80/2025 §4 | Adds citizens of states that apply the OECD Codes of Liberalisation (UK, US, …) to group т. 1; no own commencement date, so about 03.10.2025. Exact list of states unconfirmed. | confirmed (list unconfirmed) | https://dv.parliament.bg/DVWeb/showMaterialDV.jsp?idMat=237490 |
| ЗЧРБ чл. 28, ал. 4 | Other foreigners: names as in the passport, date of birth, citizenship, passport number, period of stay; „незабавно“ added by ДВ 52/2025 §23. | confirmed | lex.bg ЗЧРБ |
| МЕУ merged into МИДТ (Министерство на иновациите и дигиталната трансформация) | e-gov.bg redirects to midt.gov.bg; RegiX applications go to МИДТ. | confirmed (BTA 27.05.2026) | |
| Ministry of Tourism notice replaced (between May and Nov 2026) | System-to-system applications now use **Приложение № 4** (2024 RegiX template), signed with **КЕП** by the operator (ЛИДО) or an authorised person. The 2019 e-turuslugi.com form is gone (domain does not resolve). | confirmed | Tourism Ministry ЕСТИ page (live) |
| ЕСТИ formats NOT updated | Interface PDF (13.02.2023), Minister's order, Excel template and СРН guide are byte-identical to the archived copies; the live RegiX XSD has **no issue-date field**, no citizenship, no NightsCount. | confirmed | interface PDF https://www.tourism.government.bg/sites/default/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf |
| ЕСТИ login | Email/password or КЕП. | confirmed | https://esti.tourism.government.bg/Login/Index |

## 2. What must be recorded per guest

Register content: Minister's order **Т-РД-04-10 / 11.06.2019** (read in full; the handwritten number may read
Т-РД-24-10): full name; ЕГН/ЛНЧ/personal identification number; date of birth; sex; citizenship; document number
(non-EU: "номера и серия"); issuing country; floor, room; arrival; departure; nights; tourist package (yes/no).
**Keep the register at least 2 years** (order т. 3). ЕСТИ itself keeps data 10 years (Наредба за НТР чл. 8, ал. 4).
https://www.tourism.government.bg/sites/default/files/documents/2019-06/zapoved.pdf

**No regime requires the guest's home address** (confirmed for ЗТ чл. 116 and the order, the CSV/RegiX formats,
the categorisation ordinance чл. 32, ЗМДТ tourist tax, Reg. (EU) 2024/1028; likely for ЗЧРБ — the address card of
чл. 18 is the guest's own duty and concerns the address *in Bulgaria*; the hoteliers' separate МВР filing
(ППЗЧРБ чл. 9) was repealed from 09.07.2021). Only an invoice (фактура), if issued, needs the buyer's address
(ЗДДС чл. 114). Do not ask for home address, email or phone at check-in (Airbnb policy from 2026-11-20, GDPR
minimisation). Unclear: ЗГР чл. 99, ал. 3 "специални книги" (content undefined).

Fields versus the MRZ (code strip):

| Field | Needed for | From the MRZ | Guest action |
|---|---|---|---|
| Last / first name | everyone (CSV mandatory) | partly: Latin, no diacritics, may be cut at 30/39 chars | confirm; foreigners fix spelling to the printed page |
| Middle (father's) name | Bulgarians in practice | hint only | Bulgarians type/confirm |
| Cyrillic names for Bulgarians | **only the paper-register template** (order item 2 → ЗТ 116(2)(3)); CSV sets no script | no | safe practice; unconfirmed for CSV |
| Birth date | everyone | yes (2-digit year; ЕГН fixes the century for Bulgarians) | confirm |
| Sex M/F | everyone | partly: German ID cards always `<` (PAuswG §5(4)); "X" passports | choose |
| Citizenship | everyone (order; no CSV column) | partly: XXA/XXB/XXC/XXX, UN*, GB* codes are not citizenships | confirm / choose |
| ЕГН / ЛНЧ | Bulgarians; foreigners registered with МВР | ЕГН yes (BG ID optional data, BG passport personal number); ЛНЧ no | foreign residents type ЛНЧ |
| "административен идентификатор" of non-BG guests | group т. 1 by law; order wants a personal number for all | sometimes (TD3 personal number) | keep locally; **no ЕСТИ field** |
| Document type | everyone | yes for passports and ID cards | DRL (driving licence) typed |
| Document number | everyone (law/order; CSV max 20) | yes (TD1 overflow can exceed 20) | — |
| Issuing country (ISO alpha-2) | everyone | yes (D→DE; RKS/EUE/UN*/X** by hand) | — |
| **Document date of issue** | group т. 1 (BG/EU/EEA/CH/OECD) since 01.10.2025 | **no** (MRZ has expiry only) | worked out on the device from the MRZ expiry date where the issuing state's validity rules are listed (Bulgarian ID cards and passports), then confirmed; else typed (since 2026-12-07, [decision 77](../decisions.md#changes-after-the-mrz-spike-2026-12-07); before that it was read from the printed side); **no ЕСТИ field yet** |

From the booking/settings, not the guest: place УИН (СФ-3РФ-1Ц9-А0, СФ-3РШ-1Ц9-А0; DIGIT 3, checked in ЕСТИ 2026-11-24), registration UID and
date-time, check-in/out date-time, floor, room, tourist package, average night price (currency since the euro
unconfirmed), NEW/UPD/DEL.

Children: no rule found; the parent types a Bulgarian child's ЕГН; what goes in the document columns for a child
without a document is unconfirmed (ask the Ministry).

Privacy: ЗЗЛД чл. 25г allows copying an identity document only where a law provides for it — none does for
hoteliers. Never store, upload or email ID images; extract on the device and discard (КЗЛД ППН-01-608/2018 accepted
reading data off an ID, as opposed to copying it). GDPR paperwork still needed: Art. 13 notice (basis Art. 6(1)(c)
with ЗТ чл. 116 / ЗЧРБ чл. 28(4); recipients per ЗТ чл. 116, ал. 7), Art. 30 record, Art. 28 processor terms.

## 3. Machine access (RegiX "система-система"): the process

Operation `TechnoLogica.RegiX.MtEstiAdapter.APIService.IMtEstiAPI.SendInfoForAccomodationRegister`, still live.
Governing rules: RegiX Общи условия, order МЕУ-13449/19.08.2024. Small operators do get access: an apartment
operator appears in the live RegiX usage feed (Oct–Nov 2026). No state fee found.

| # | Step | Who | Status |
|---|---|---|---|
| 0 | Confirm both НТР registrations name the company (ЕИК) as operator (ЛИДО); if not, file a new заявление-декларация (categorisation ordinance чл. 34(3)). Check the company's ЕСТИ profile lists both places and note each УИН exactly (Cyrillic letters). | owner | confirmed need |
| 1 | Start the **CSV route now**: upload at every check-in (law says „незабавно“; monthly batching does not meet it). Data for a month locks 7 days after month end (Наредба за НТР чл. 8, ал. 3). | owner | confirmed |
| 2 | Get a **КЕП** for the company representative (or a power of attorney for a proxy). | owner | confirmed |
| 3 | Email МИДТ the blocking questions (§5) before filing; decide where the RegiX client runs. | owner/dev | likely |
| 4 | Possibly register a consumer profile and system on https://info-regix.egov.bg (eAuth with КЕП). Its form asks for a service code a hotelier lacks — ask. | owner | unconfirmed |
| 5 | Fill **Приложение № 4** (2024): own information system, HTTPS, OID "няма"; annex per place (name, УИН, ЛИДО, ЕИК, address/contacts, system name/description/developer = own company/technologies); legal basis „чл. 116, ал. 2, т. 2 и ал. 6, т. 2 от Закона за туризма“; contact persons per Общи условия чл. 10, ал. 7 (data accuracy, operability, checks); possibly an internal order naming the admin-profile person (чл. 10, ал. 6). The annex table has 7 rows, so both apartments likely fit in one application. Template: https://unifiedmodel.egov.bg/wps/portal/unified-model/for-developers/tech-info-for-integration/tech-info-for-integration/#anchor5 (cover letter still addressed to МЕУ — check for a МИДТ version). | owner | confirmed form |
| 6 | Submit, signed with КЕП, via ССЕВ (https://edelivery.egov.bg) to МИДТ, or e-signed email to regix@egov.government.bg (cc regix@e-gov.bg; sources disagree), or paper. Ask the Ministry of Tourism (data owner) to give its opinion promptly (14 days, silence = consent). | owner | likely |
| 7 | МИДТ commission issues an **OID** and opens test access. No deadline — plan weeks. | МИДТ | confirmed |
| 8 | Generate a test key + CSR (`openssl req -new -newkey rsa:2048 -nodes …` with the OID in the subject; unencrypted key for Cloudflare), receive the client certificate + regix-test CA chain. | dev | confirmed |
| 9 | Ministry of Tourism links the OID to both places (one `regix_oid` per place). Ask them to add both class В УИНs to **estitest** (the 2019 preload covered categorised places only). | Tourism Ministry | likely |
| 10 | Build and test: SOAP 1.1 `Execute` to https://service-regix-test.egov.bg/RegiXEntryPointV2.svc/basic, one person per call, Insert/Update/Cancel; persist the returned RegistrationId (no lookup operation). | dev | confirmed |
| 11 | Production: commission protocol → minister's order → new production CSR → certificate (regix-sub-CA). Weeks to months. | МИДТ | confirmed |
| 12 | Go live on https://service-regix.egov.bg/RegiXEntryPointV2.svc/basic; keep the CSV export as fallback; track certificate expiry. Consumer duties: an electronic journal per access with extracts within 5 working days (Общи условия чл. 13); report technical changes (чл. 12, ал. 4). | owner/app | confirmed |

Technical notes:
- SOAP 1.1 over HTTPS, TLS 1.2, client certificate requested in the handshake; endpoints not Cloudflare-proxied.
- Cloudflare Workers: `mtls_certificates` binding presents the client certificate (`wrangler mtls-certificate upload`); local
  dev needs `"remote": true` (no local simulation). Build XML as escaped text; parse with a pure-JS XML parser.
- ~~IP allow-listing risk~~ Resolved 2026-12-03: МИДТ wrote that a fixed IP address is not required for HTTPS access, so
  no relay is needed. (Before: Общи условия чл. 7, ал. 2 mentions „ограничаване на достъпите по IP адрес“ and Workers
  have no fixed egress IP.)
- One OID per place (МИДТ, 2026-12-03), so one client certificate per apartment: one `mtls_certificates` binding each,
  chosen by the apartment being registered.
- Payload rules (live XSD): Sex M/F; IdentityNumber exactly 10 digits; document type ICA/PAS/DRL; ISO alpha-2 country;
  dates `xs:dateTime` with offset; do not send NightsCount; RegistrationUID ≤ 100 chars, unique per place (idempotency key).
  HTTP 200 ≠ success: check `HasError`. Faults may echo payload — scrub before logging.
- 2022 adapter source (https://github.com/governmentbg/RegiX-3-): nights = (CheckOut − CheckIn).Days, truncating — check
  the count ЕСТИ shows (it drives the tourist tax); УИН matched by prefix + trailing "0".

Alternatives: manual CSV upload (free, recommended now); manual web entry; vendors — none confirmed as a RegiX consumer
(Chekin documents a monthly manual CSV; ChargeAutomation claims direct submission, mechanism undisclosed; Hostify logs in
with the host's ЕСТИ password). Beds24 has no ЕСТИ integration.

## 4. Recommendation

1. Launch on the CSV route, uploading at each check-in; shape the data model on the RegiX XSD plus CSV limits.
2. Collect only the ЕСТИ fields, citizenship and the document issue date; no home address. Encrypt; keep ≥ 2 years; purge.
3. File for machine access now (cost: a КЕП and an hour of paperwork; lead time unknown), after the МИДТ questions.
4. RegiX client as a Worker with one mTLS binding per apartment, behind a transport interface (no static IP needed).

## 5. Open questions for the authorities

МИДТ (regix@egov.government.bg, confirmed 2026-12-03). Questions 1–4 were answered on 2026-12-03:
1. ~~Channel; is Приложение № 4 current?~~ Current; any channel, e-mail to regix@egov.government.bg.
2. ~~Is Приложение № 4 enough?~~ Yes, no info-regix consumer profile needed.
3. ~~One OID for both apartments?~~ No: a unique OID for every place.
4. ~~Static IP?~~ Not required.
(Also answered: filing through a representative with a power of attorney is allowed, Общи условия чл. 18, ал. 1.)
5. Certificate validity, renewal, turnaround per step, fees; key generated off-machine and held in a cloud certificate store — acceptable?
6. Expected CallContext values (ServiceURI, ServiceType, LawReason); leave annex field 1.5 "ЕГН" blank for a company?

Ministry of Tourism, ЕСТИ team (esti.mn@tourism.government.bg):
7. How to submit the document issue date and the non-Bulgarian "административен идентификатор" required since 01.10.2025; when the formats change; which states count as OECD-Codes states.
8. Is the OID linked to our places automatically; (answered: the ЕСТИ УИНs are СФ-3РФ-1Ц9-А0 and СФ-3РШ-1Ц9-А0); please add both to estitest.
9. How nights are computed from check-in/out times; is AveragePrice in EUR since 01.01.2026?
10. Can CSV-filed registrations be updated over RegiX; shared UID namespace; may both channels be used?
11. How to register children, especially without a document; are Latin names accepted for Bulgarians; is a per-check-in CSV upload "незабавно"?

МВР / СДВР „Миграция“: 12. Confirm a class В operator filing in ЕСТИ under ЗЧРБ чл. 28, ал. 4 has no separate чл. 28, ал. 3 notice or address-card duty.

Столична община / ГРАО: 13. Does ЕСТИ satisfy the ЗГР чл. 99, ал. 3 guest-book duty?
