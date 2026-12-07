# Research: Bulgaria ЕСТИ and SwitchBot Open API (keypad passcodes)

Researched 2026-11-21 for a Next.js + Payload CMS guest app (1-5 apartments, single host, Bulgaria).

Conventions used below:
- Every claim has a source URL beside it.
- UNCONFIRMED = could not be confirmed from a primary source (official site, official repo, legal text). Secondary/vendor sources are labelled as such.
- Access note: `tourism.government.bg`, `esti.tourism.government.bg`, `info-regix.egov.bg` and `e-gov.bg` refused connections from my network (ECONNREFUSED / timeout, likely geo-filtering). I therefore read the official Ministry pages and PDFs through Internet Archive snapshots of the same URLs. Content is the official text as archived; the snapshot date is given in each URL. Re-check live pages from a Bulgarian IP before building.
- The Tourism Act text I could read is the Ciela print dated 14/08/2024 (as amended up to ДВ бр. 41 от 10.05.2024). Later amendments (2025-2026) were not checked and are UNCONFIRMED.

---

## 0. Bottom line

| Question | Answer |
|---|---|
| Can a small host's own software submit to ЕСТИ automatically? | **Yes, technically, but with heavy onboarding.** There is an official machine channel ("система-система") via the state RegiX exchange, plus an official CSV upload format. The machine channel needs a paper or e-signed application to the Ministry of e-Government (МЕУ), an OID per software installation, and a client SSL certificate issued by МЕУ. It is not a simple API key. The CSV route needs only a normal ЕСТИ account but the upload is a manual step. |
| Is there public technical documentation? | Partly. The Ministry publishes a 5-page field-level description (PDF). The RegiX operation spec lives on `info-regix.egov.bg` (a JavaScript app I could not render). No WSDL/OpenAPI was readable. |
| SwitchBot keypad code create/delete | `POST /v1.1/devices/{keypadId}/commands` with `createKey` / `deleteKey`. Results are asynchronous (webhook). The create response gives no key id. You find the id by re-reading `GET /v1.1/devices` (`keyList`). Delete is documented but **reported not to work reliably**. See Part 2. |

---

# PART 1: Bulgaria ЕСТИ

## 1.1 Legal duty

| Claim | Source |
|---|---|
| Persons carrying out hotel-keeping ("лицата, извършващи хотелиерство") must keep a register of accommodated tourists with content set by the Minister of Tourism; entries are made "незабавно при настаняването на туриста" (immediately on accommodating the tourist). Tourism Act (Закон за туризма, ЗТ), Art. 116(1). | ЗТ text: https://transition-pathways.europa.eu/system/files/2024-10/zakon_tourism_2024-05.pdf (Ciela print 14/08/2024; also official portal https://parliament.bg/bg/laws/ID/14039, JS app, not machine-readable for me) |
| The register may be kept (a) in the Ministry's centralised system (the ЕСТИ web app), (b) in the host's own information system, or (c) on paper. Class А and Б places must use (a) or (b). Art. 116(2)-(3). Class В (guest rooms and guest apartments) is not named in Art. 116(3) or (4), so by the text all three options appear open to it. The class-В reading is my inference, UNCONFIRMED by an official statement. | same ЗТ PDF |
| Statutory class В = "стаи за гости и апартаменти за гости". Registration is with the mayor (Art. 128(2), Art. 129а). | same ЗТ PDF |
| Data from the register must be entered into ЕСТИ (Art. 116(5)). If the register is the Ministry's web app (2)(1): data is reflected automatically. If it is the host's own system (2)(2): the host "осигурява автоматизиран оперативно съвместим обмен" with ЕСТИ, "по реда на Закона за електронното управление или чрез интерфейси за директна свързаност". If paper (2)(3): the host enters it into ЕСТИ via the public web/other interface. Art. 116(6). | same ЗТ PDF |
| The Ministry states all hoteliers, "включително физическите лица", offering guest rooms, guest houses and guest apartments must submit to ЕСТИ since 1 Oct 2019, citing Art. 116(5) ЗТ. | https://www.tourism.government.bg/bg/kategorii/edinnata-sistema-za-turisticheska-informaciya (archive snapshot used: https://web.archive.org/web/20241212075447/https://www.tourism.government.bg/bg/kategorii/edinnata-sistema-za-turisticheska-informaciya) |
| Access to the data (not public): the hotelier for own guests; the municipality (counts, nationality, nights); НАП (counts, nationality, nights); Minister of Interior and ДАНС (all Art. 116(5) data); НСИ (aggregates). Art. 116(7). | ЗТ PDF above |
| Foreigners: Art. 28(4) of the Foreigners Act: hoteliers register a foreigner in the Art. 116(1) register with full names as in the passport/travel document, date and year of birth, citizenship, passport/travel-document number, and period of stay. (Art. 28(3) separately requires anyone who gives shelter to a foreigner to notify MВР within 3 days; whether that is satisfied by the hotelier's ЕСТИ entry is UNCONFIRMED.) | Закон за чужденците в РБ, текст по ДВ бр. 79/2024: https://www.mfa.bg/upload/138160/%D0%97%D0%B0%D0%BA%D0%BE%D0%BD%20%D0%B7%D0%B0%20%D1%87%D1%83%D0%B6%D0%B4%D0%B5%D0%BD%D1%86%D0%B8%D1%82%D0%B5%20%D0%B2%20%D0%A0%D0%B5%D0%BF%D1%83%D0%B1%D0%BB%D0%B8%D0%BA%D0%B0%20%D0%91%D1%8A%D0%BB%D0%B3%D0%B0%D1%80%D0%B8%D1%8F.pdf (Art. 28) |

### Penalties (ЗТ, same PDF)
- Not keeping the Art. 116(1) register: fine 2000 BGN / 7000 BGN property sanction for companies (Art. 213(1)); repeat 4000 / 14000 (213(2)).
- Not keeping it as Art. 116 requires: 100-1000 BGN fine (213(3)).
- Not providing or performing data exchange under Art. 116(6)(2) and (3): 1000 BGN fine / 5000 BGN for companies (213(5)); repeat 2000 / 10000 (213(6)).
- Not meeting duties to supply information to ЕСТИ: 100-1000 BGN fine (Art. 225(1)).
- Source: https://transition-pathways.europa.eu/system/files/2024-10/zakon_tourism_2024-05.pdf. Amounts are in BGN as printed in the 2024 text. Bulgaria adopted the euro on 1 Jan 2026, so the current statutory amounts are probably expressed in EUR: UNCONFIRMED.

## 1.2 Deadline after arrival

| Claim | Source |
|---|---|
| Register entries: "незабавно при настаняването" (immediately upon accommodation). Art. 116(1). | ЗТ PDF: https://transition-pathways.europa.eu/system/files/2024-10/zakon_tourism_2024-05.pdf |
| Paper-register route only: entry into ЕСТИ "в срок до 24 часа от вписването или промяната". For huts etc. in areas with no connectivity, once a week. Art. 116(6)(3). | same |
| For a host's own system (the route a guest app would use) the law gives no separate hour count: it demands automated interoperable exchange (Art. 116(6)(2)), so "immediately" is the operative standard. This is my reading of the text, not an official interpretation. | same |
| During the 2019 public consultation the Ministry rejected a request to replace "immediately" with a longer period because Art. 116 ЗТ does not allow it. | https://www.tourism.government.bg/sites/tourism.government.bg/files/uploads/2019_gg/9stanovishta_obshtestveni_konsultacii.pdf (seen only via search summary; the Ministry host refused my connection). Treat as UNCONFIRMED detail. |
| Vendors report monthly CSV workflows (Chekin) that do not match "immediately". Whether the Ministry tolerates that in practice is UNCONFIRMED. | https://support.chekin.com/en/bulgaria-unified-tourist-information-system-esti (secondary) |

## 1.3 Data fields

### What the law says goes into ЕСТИ (Art. 116(5) ЗТ)
> **Outdated since 01.10.2025** (ДВ 52/2025 and 80/2025). See [esti-2026-update.md](esti-2026-update.md) §1–2. The application steps in §1.4 are also superseded by §3 there.
- Guests who are citizens of Bulgaria, an EU member state, an EEA state or Switzerland: number of tourists, registration date, departure date only.
- Guests from any other country: number of tourists, identifying data per Art. 28(4) of the Foreigners Act (names, date/year of birth, citizenship, passport/travel-document number, period of stay), registration date, departure date.
- Source: https://transition-pathways.europa.eu/system/files/2024-10/zakon_tourism_2024-05.pdf

### What the Ministry's machine interface actually asks for
Source: "Описание на интерфейсите за комуникация с ЕСТИ" (Ministry of Tourism, 13 Feb 2023), https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf (archive copy used: https://web.archive.org/web/20250125185904if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf). Landing page: https://www.tourism.government.bg/bg/kategorii/edinna-sistema-za-turisticheska-informaciya/interfeysi-za-komunikaciya-s-edinnata-sistema

System-to-system (RegiX operation `SendInfoForAccomodationRegister`):

| Field | Required? |
|---|---|
| `AccomodationPlaceUIN` (unique number of the accommodation place from the National Tourist Register) | yes (sent with every batch; ЕСТИ identifies the place by it) |
| `Change` = Insert / Update / Cancel | yes |
| `RegistrationUID` | yes |
| Person: `FirstName`, `FamilyName` | mandatory only if the tourist is NOT a citizen of BG/EU/EEA/CH (Art. 116(5)(2)) |
| Person: `MiddleName` | optional |
| Person: `Sex` (M/F) | yes, all guests |
| Person: `BirthDate` | yes, all guests |
| Person: `IdentityNumber` (ЕГН or ЛНЧ) | optional in this channel |
| Person: `IdentityDocumentTypeCode` (ICA id card, PAS passport, DRL driving licence) | mandatory only for non-BG/EU/EEA/CH |
| Person: `IdentityDocumentNumber` | mandatory only for non-BG/EU/EEA/CH |
| Person: `IdentityDocumentCountryCode` (ISO 3166-1 alpha-2) | yes (listed mandatory) |
| Registration: `RegistrationDate` (date+time), `CheckInDate`, `CheckOutDate` (date+time) | yes |
| Registration: `NightsCount`, `Floor` | optional |
| Registration: `Room` | yes |
| Registration: `TouristPackage` (flag) | yes |
| Registration: `AveragePrice` (per night) | yes |
| Update: `RegistrationId` + Person/Registration as for insert; Cancel: `RegistrationId` | |

CSV channel (same PDF): semicolon-delimited, UTF-8 or Unicode, header row, columns include `AccomodationPlaceUin`, `AccomodationRegisterUin`, `RegistrationDate`, `IdentityNumber`, `FirstName`, `MiddleName`, `LastName`, `BirthDate`, `GenderTypeCode`, `IdentityDocumentTypeCode`, `IdentityDocumentNumber` (max 20 chars), `IdentityDocumentCountryCode`, `Floor`, `Room`, `CheckInDate`, `CheckOutDate`, `TouristPackage`, `AvgNightPrice`, `RegistrationTypeCode` (NEW/UPD/DEL). Date format `DD.MM.YYYY HH:MI`. In the CSV description FirstName and LastName are listed as mandatory for everyone, which differs from the RegiX description (names mandatory only for non-EU). Treat the stricter CSV rule as the safe default.

Note the gap between law and interface: the law lists only counts and dates for EU/EEA/CH/BG guests, while the interface also requires sex, birth date and issuing country for everyone. The authoritative register content is set by the Minister's order: https://www.tourism.government.bg/bg/kategorii/edinnata-sistema-za-turisticheska-informaciya/zapoved-za-opredelyane-na-sudurzhanieto-na (I could read the landing page via archive but the PDF was truncated). The register template (Excel layout) has columns: reg. no., registration date and time, EGN/LNCh, citizenship, names (Cyrillic for Bulgarians, Latin for foreigners per the national document), sex, date of birth, identity document type, document number, issuing country, floor, room/apartment, arrival date+time, departure date+time, nights, tourist package, average price per night, cancelled flag: https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-06/obrazec_za_eksel.pdf (archive copy: https://web.archive.org/web/20241109010832if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-06/obrazec_za_eksel.pdf).

### Bulgarian vs foreign guests
Different, as above. The web form also asks first whether the tourist is Bulgarian or foreign and, for foreigners, citizenship; ЕГН must be exactly 10 digits or blank; document types offered are "Лична карта", "Паспорт", "Шофьорска книжка". Source: Ministry user guide for СРН, https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_potrebitelite_na_srn.pdf (archive copy: https://web.archive.org/web/20241109012834if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_potrebitelite_na_srn.pdf).

### Children
UNCONFIRMED. None of the official texts I could read contains a rule for minors or children without their own identity document. The interface has no exemption flag: `BirthDate` and `Sex` are required for every person. Whether each child must be a separate registration, and what to enter when a child has no document, needs a written answer from esti.mn@tourism.government.bg (contact published at https://web.archive.org/web/20241109012834/https://www.tourism.government.bg/bg/kategorii/edinnata-sistema-za-turisticheska-informaciya/informaciya-otnosno-dostup-do-internet).

### Privacy note
ЕСТИ stores name, document number and ЕГН/ЛНЧ in encrypted form, per the Ministry's guide: https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_podateli_na_informaciya.pdf (archive copy: https://web.archive.org/web/20241109012834if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_podateli_na_informaciya.pdf). A claimed 10-year retention in ЕСТИ under the National Tourist Register ordinance appeared only in a search summary: UNCONFIRMED.

## 1.4 Integration: how a host can submit

The Ministry lists three ways (guide + interface PDF):

1. **Web UI (СРН)**: single entry or Excel/CSV file upload by a logged-in user. Source: https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_podateli_na_informaciya.pdf (§4, §4.1).
2. **Text-file (CSV) upload** in the approved format. "За подаване на данни посредством импорт на текстови файл е нужен само профил в ЕСТИ." (Only an ЕСТИ profile is needed.) Source: interface PDF (§4).
3. **Automatic "система-система"** via RegiX. "Подаването на данни се извършва през средата за междурегистров обмен (RegiX)." Source: interface PDF (§1).

### What is required for the machine channel (interface PDF §3 and §4)
Per separate installation of the hotel software at a separate place for accommodation:
1. On behalf of the hotelier, an application to МЕУ (Ministry of e-Government) for access to the RegiX exchange, filed on paper or as an electronically signed document.
2. МЕУ issues an OID for that installation.
3. Generate a certificate request containing the OID.
4. МЕУ issues the certificate.
5. Configure the software to call the RegiX entry point, present the certificate, and send the accommodation place's unique identifier (from the National Tourist Register) with each batch.
6. Recommended: do 3-5 first against the test environment. For testing you need an ЕСТИ test profile plus a МЕУ-approved test-RegiX application.
- Source: https://web.archive.org/web/20250125185904if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf
- A separate Ministry of Tourism form existed from Dec 2019: "Заявление за предоставяне на възможност за предаване на данни до ЕСТИ чрез централния компонент за свързаност 'система-система'" (fields: name of the person operating the site, ЕИК/БУЛСТАТ (marked required), site address, information system name/description/developer/technology). Signed electronically through Evrotrust. Notice: https://web.archive.org/web/20250125182725/https://www.tourism.government.bg/bg/kategorii/edinna-sistema-za-turisticheska-informaciya/na-vnimanieno-na-hotelierite-zayavlenie-za ; form: https://web.archive.org/web/20260115111829/https://e-turuslugi.com/form/36/45 . Whether this form is still required alongside the МЕУ application, and whether a natural person without ЕИК/БУЛСТАТ can file it, is UNCONFIRMED.

### Who can get access
- The interface PDF frames it as: the hotelier (accommodation operator) applies, for each installation of its software. It does not say "certified vendors only". Any registered accommodation provider appears eligible. Source: interface PDF §4 above.
- RegiX consumer registration is a general МЕУ procedure: register a consumer profile at `info-regix.egov.bg`, get a registration document that must be e-signed (or printed, signed and sent) to МЕУ, then a transport SSL certificate via CSR. Applications go to regix@e-gov.bg or paper to ДАЕУ (Държавна агенция "Електронно управление"). Source (archived official page): https://web.archive.org/web/20240217101940/https://e-gov.bg/wps/portal/agency/about-us/administration-service/info-administrations/info-integration/regix
- That page also says real-data access follows "одобрени правни основания" (approved legal bases) after test integration. The legal basis for hoteliers is Art. 116(6)(2) ЗТ.

### Authentication
- Machine channel: client TLS certificate (transport SSL certificate) tied to an OID, issued by МЕУ via a CSR. This is not a qualified e-signature (КЕП) and not a username/password. A КЕП or other e-signature is needed only to sign the paper application if you submit it electronically (paper is allowed). Source: https://web.archive.org/web/20240217101940/https://e-gov.bg/wps/portal/agency/about-us/administration-service/info-administrations/info-integration/regix and the interface PDF.
- Web portal login: the 2019 guide describes users created by a super-user who receive an email activation and set a password; users may also have a "секторен идентификатор" (sector identifier). Source: https://web.archive.org/web/20241109012834if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_podateli_na_informaciya.pdf (§6.1.2, §6.4). A property-manager blog says registration yields a username and password by email (https://www.bnbmanager.bg/post/%D1%80%D0%B5%D0%B3%D0%B8%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D1%8F-%D0%BF%D0%BE-%D0%B5%D1%81%D1%82%D0%B8, secondary), while another vendor says sign in "with KEP or NRA PIN" (https://rentassist.bg/en/, secondary). The current portal login method is UNCONFIRMED.

### Public technical documentation
- Field-level description: the PDF above (public).
- RegiX operation page (service contract for `SendInfoForAccomodationRegister`): https://info-regix.egov.bg/public/administrations/MT/registries/operations/TechnoLogica.RegiX.MtEstiAdapter.APIService.IMtEstiAPI/SendInfoForAccomodationRegister (JavaScript app; I could not read content; the name suggests a WCF/SOAP-style service interface `IMtEstiAPI`, but the protocol is UNCONFIRMED).
- RegiX consumer guides: https://info-regix.egov.bg/public/guides/Guides.md and https://info-regix.egov.bg/public/guides/07.RegixInfo.md (not readable by me; search summaries say they cover client SSL certificate requests for Windows Certificate Store, Java Key Store and OpenSSL).
- The Ministry's 2019 submitter guide mentions an XML "web service" in a "предварително договорен XML формат" (pre-agreed XML format) for hotel systems: https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_podateli_na_informaciya.pdf (§1).
- ЕСТИ test environment exists (registration in the test environment announced 26 Jun 2019): https://www.tourism.government.bg/bg/kategorii/edinnata-sistema-za-turisticheska-informaciya/testova-sreda-na-esti-i-srn (listed on the category page snapshot above).

### Feasibility for a small single host's own software
- **Machine submission: possible, not trivial.** Prerequisites are formal and per-installation (OID + certificate + МЕУ application). Nothing I read says the host must be a company or a certified vendor. Unclear points (UNCONFIRMED): (a) whether one installation serving several apartments (several УИК) needs one OID or several; (b) whether a natural person is accepted without ЕИК/БУЛСТАТ on the Ministry form; (c) turnaround time at МЕУ.
- **Pragmatic fallback:** the app generates the Ministry CSV; the host uploads it in the ЕСТИ web UI (needs only an ЕСТИ profile). This satisfies the file channel but is not "immediate".
- Automating the ЕСТИ web portal with a browser robot: no official statement found. UNCONFIRMED and not recommended without asking the Ministry.

## 1.5 Known software that integrates (all vendor claims, secondary sources)

| Product | What it does with ЕСТИ | Source |
|---|---|---|
| Chekin | Collects data, generates the ЕСТИ CSV monthly, host uploads it to the ЕСТИ portal manually. Needs UIN, floor, room, average price in property settings. | https://support.chekin.com/en/bulgaria-unified-tourist-information-system-esti |
| Clock PMS+ | "ESTI export": manual export of a file imported on the authority's site. | https://clock-software.com/products/integrations/esti-export |
| ChargeAutomation | Claims data is "sent directly to ESTI"; no technical detail, no PMS list on the page. | https://chargeautomation.com/guest-compliance/bulgaria-esti-live/ |
| RentAssist (rentassist.bg) | Claims fully automatic submission, "Real-time sync with ESTI servers"; plans from 0 to 39 EUR per month. | https://rentassist.bg/en/ |
| ESTI Pro (esti.bg) | Per a search-result summary: pulls Hostify bookings, builds XML, sends to RegiX. Site returned HTTP 503 for me, so UNCONFIRMED. | https://esti.bg/ |
| Capella (PetroffSoft), Microinvest Хотел Pro, Smart Hotel, LumoPM, Zaeto, HostApart | Mentioned in search summaries as ЕСТИ export or file generation; Zaeto says the hotelier uploads the file himself. Mechanism UNCONFIRMED. | https://capella.petroffsoft.bg/ , https://www.microinvest.net/BG/ , https://zaeto.bg/ , https://lumopm.com/ , https://sofialuxrentals.com/en/pms-for-short-term-rentals-hostapart/ |

No official Ministry list of certified or integrated PMS vendors was found. UNCONFIRMED whether one exists.

## 1.6 Bulgarian tourist tax (туристически данък)

Source for all rows: Закон за местните данъци и такси (ЗМДТ), Art. 61р-61т. I could only read the version consolidated in Jan 2022 (https://web.archive.org/web/20220120211545if_/https://www.minfin.bg/upload/46885/ZAKON_za_mestnite_danyci_i_taksi.pdf). Later amendments, including euro conversion, are UNCONFIRMED.

| Point | Detail (2022 text) |
|---|---|
| Taxable event / liable person | Nights are taxed; liable persons are those offering nights, i.e. the host, not the guest (Art. 61р(1)-(2)). |
| Where paid | Into the budget of the municipality where the accommodation is (Art. 61р(3)). |
| Invoice/receipt | The tax must be shown separately on the document issued to the guest (Art. 61р(4)). |
| Declaration | Host files a declaration on the standard form by 31 January each year for the previous calendar year (Art. 61р(5)). |
| Rate | Set by municipal council ordinance, 0.20 to 3.00 BGN per night by locality and category/registration of the place (Art. 61с(1)). Current euro bounds: UNCONFIRMED (a vendor blog quotes 0.51 EUR for Sofia and 0.20 EUR for Plovdiv, secondary: https://www.bnbmanager.bg/post/%D1%80%D0%B5%D0%B3%D0%B8%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D1%8F-%D0%BF%D0%BE-%D0%B5%D1%81%D1%82%D0%B8). |
| Who calculates | A municipal employee computes the monthly amount "въз основа на данни от Единната система за туристическа информация" by multiplying nights provided by the rate (Art. 61с(2)). |
| ЕСТИ link | The Ministry of Tourism passes ЕСТИ data automatically to the Ministry of Finance right after each month and year end; МФ forwards to municipalities within three days (Art. 61с(3), (6)). |
| Payment | Due by the 15th of the month following the month the nights were provided (Art. 61с(7)). |

Practical consequence: the tourist tax base is the night count the host reports into ЕСТИ. Errors or late data in ЕСТИ feed straight into the tax calculation.

## 1.7 UNCONFIRMED list (Part 1)
- Current (post-May-2024) text of Art. 116 and of the penalty articles; any 2025-2026 changes tied to Regulation (EU) 2024/1028 (applies from 20 May 2026 per a secondary vendor page https://rentassist.bg/en/). A 2026 ЗТ bill I found (сигн. 51-654-01-13/28.01.2026) concerns national resorts, not ЕСТИ: https://namrb.org/bg/deynost/stanovishta/stanovishte-po-zakonoproekt-za-izmenenie-i-dopalnenie-na-zakona-za-turizma-sign-51-654-01-1328012026-g-nesen-ot-grupa-narodni-predstaviteli
- Handling of children and minors.
- Whether class В hosts may use a paper or own-system register (my reading: yes).
- Current ЕСТИ web login method.
- Transport protocol of the RegiX service, WSDL or schema availability, rate limits, certificate validity period.
- One OID versus several for several apartments; turnaround time at МЕУ.
- Whether the Ministry accepts monthly CSV uploads in lieu of "immediate" submission.
- Current euro limits of the tourist tax and euro amounts of ЗТ fines.

---

# PART 2: SwitchBot Open API (keypad passcodes)

Primary sources: official repo https://github.com/OpenWonderLabs/SwitchBotAPI (README.md and `devices/locks-security/*.md`, last push 2026-11-20 per the GitHub API), plus the repo's public issue tracker for observed behaviour. Version: API v1.1, base host `https://api.switch-bot.com`.

## 2.1 Authentication and limits

| Item | Detail | Source |
|---|---|---|
| Credentials | Open Token and Secret from the SwitchBot app (app V6.14 or later). | https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/README.md (section "Open Token and Secret Key") |
| Signing | Headers `Authorization` (token), `sign`, `t` (13-digit ms timestamp), `nonce` (random UUID). The README prose says HMAC-SHA256 of `token + t` uppercased, but the code samples sign `token + t + nonce` with HMAC-SHA256 and Base64-encode; follow the code samples. Node sample: `crypto.createHmac("sha256", secret).update(token + t + nonce).digest("base64")`. | README, sections "How to Sign?" and "JavaScript example code" |
| POST content type | `application/json; charset=utf8`. | README "Content-Type" |
| Rate limit | "The amount of API calls per day is limited to **10000** times." The README says exceeding it returns "Unauthorized" (the error table also lists 429). | README "Request limit" and "Standard HTTP Error Codes" |
| Use restriction | "This API is limited to personal uses. It is prohibited for commercial uses or for large-scale applications." Commercial use: contact SwitchBot via the form linked in the README. A rental business app may fall under "commercial"; ask SwitchBot. | README "Introduction" |
| Error codes | 151 device type error, 152 device not found, 160 command not supported, 161 device offline, 171 hub device is offline, 190 internal error / state not synced / bad command format. | README "Error codes" |

## 2.2 Which devices and is a Hub needed

| Question | Answer | Source |
|---|---|---|
| Which devices accept `createKey` / `deleteKey`? | Keypad, Keypad Touch, Keypad Vision, Keypad Vision Pro (documented as Control Commands), and also Lock Vision and Lock Vision Pro (keypad built into the lock). | https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/locks-security/keypad.md , keypad-touch.md , keypad-vision.md , keypad-vision-pro.md , lock-vision.md , lock-vision-pro.md (same folder) |
| Lock, Lock Lite, Lock Pro, Lock Ultra, Lock Ultra Max, Lock Pro Matter Enabled | Their API docs list only `lock`, `unlock`, `deadbolt` (no passcode commands). Passcodes are created on the keypad device, which is paired to the lock (the keypad's `lockDeviceId` field is the paired lock MAC). | `devices/locks-security/lock.md`, `lock-pro.md`, `lock-ultra.md`, `lock-lite.md` in the same repo folder |
| Keypad/lock pairing | SwitchBot support: Keypad Vision works with Lock, Lock Pro and Lock Ultra. Lock Lite pairing with keypads: UNCONFIRMED (README notes Lock Lite is "Currently only available in Japan"). | https://web.archive.org/web/20250716104304/https://support.switch-bot.com/hc/en-us/articles/32547407760791-Is-Lock-Lock-Pro-Also-Compatible-with-SwitchBot-Keypad-Vision ; README device table |
| Hub needed? | Yes for any cloud/API use: README says a Hub must be added first. SwitchBot support says remote add/remove of passcodes requires a Hub within Bluetooth range; listed hubs: Hub Mini, Hub 2, Hub Mini Matter Enabled, app 9.5+ (snapshot dated 2025-07-10; Hub 3/Hub 4 not listed there, so UNCONFIRMED for them). Error 171 = hub offline. | README "Legacy Cloud Services" (note: from app V9.0 the "Cloud Services" toggle is gone); https://web.archive.org/web/20250710111401/https://support.switch-bot.com/hc/en-us/articles/13280021958423-Is-It-Possible-to-Add-the-Password-for-SwitchBot-Keypad-Touch-Remotely |
| Passcode limits (type rules, max 100 per keypad, one-time codes 1-24 h, temporary up to 5 years) | Seen only in a search-result summary of a SwitchBot support article that returned HTTP 403 to me: UNCONFIRMED. | https://support.switch-bot.com/hc/en-us/articles/6590978053655-What-Kind-of-Passcode-Can-I-Use-With-My-SwitchBot-Keypad-Series |

## 2.3 Create and delete calls

### createKey
`POST https://api.switch-bot.com/v1.1/devices/{keypadDeviceId}/commands`

```json
{
  "commandType": "command",
  "command": "createKey",
  "parameter": {
    "name": "Guest Code",
    "type": "timeLimit",
    "password": "12345678",
    "startTime": 1664640056,
    "endTime": 1665331432
  }
}
```
Source for the request: README "Keypad example" and `devices/locks-security/keypad.md`.

Parameter rules (from `keypad.md` / `keypad-touch.md` / `keypad-vision*.md`, identical):
- `name`: string, unique per device ("duplicates under the same device are not allowed"). Useful: use the booking id.
- `type`: `permanent`, `timeLimit` (temporary), `disposable` (one-time), `urgent` (emergency).
- `password`: "a 6 to 12-digit passcode in plain text".
- `startTime` / `endTime`: "a 10-digit timestamp" (Unix seconds); mandatory for temporary and one-time codes.
- Response in the README: `{"statusCode":100,"body":{"commandId":"CMD166444044923602"},"message":"success"}`. Note that the control commands for keypads are asynchronous: "the actual results ... are returned from the SwitchBot server asynchronously and are delivered through a webhook" because passcodes are stored locally on the device. Source: `keypad.md` "Control Commands".

### deleteKey
```json
{
  "commandType": "command",
  "command": "deleteKey",
  "parameter": { "id": 12 }
}
```
Source: `keypad.md`. The docs are inconsistent on the id type (table says String, command row says Integer; `keyList.id` is Integer). Reports in the issue tracker use both (integer in #466, string in #498).

### Getting the key id for later deletion
- The create response/webhook documents no key id: the README example returns only `commandId`, and the webhook has `commandId`, `eventName`, `result` but no id. Source: `keypad.md` "Webhook Events".
- Documented way: `GET https://api.switch-bot.com/v1.1/devices` lists each keypad with `keyList` containing `id` (Integer), `name`, `type`, `password` (AES-128-CBC encrypted with the developer secret, with `iv`), `status` (`normal`/`expired`), `createTime`. Match your booking-named passcode by `name` to get its `id`. Source: `keypad.md` "Device List Information".
- Reported gaps in that route: a real account saw `body: {}` (no `commandId`) on 1,110 of 1,110 keypad commands over 8 days, contradicting the README sample (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/498 , comment dated 2026-10-23); the id is "not returned by design" and users ask for it or for a "list all passcodes" endpoint (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/467 , https://github.com/OpenWonderLabs/SwitchBotAPI/issues/479); `keyList` has been reported to omit time-limited codes (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/372 , 2024) and does not include `startTime`/`endTime` (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/474).

### Webhook setup (to receive create/delete results)
`POST /v1.1/webhook/setupWebhook` with `{"action":"setupWebhook","url":"https://your-domain/hook","deviceList":"ALL"}`; also `queryWebhook`, `updateWebhook`, `deleteWebhook`. Events are POSTed as JSON `changeReport` to one URL for all devices. Source: README "Webhook" section.

Create/delete result event shape (documented): `{"eventType":"changeReport","eventVersion":"1","context":{"deviceType":"WoKeypadTouch","deviceMac":"...","eventName":"createKey"|"deleteKey","commandId":"...","result":"success"|"failed"|"timeout","timeOfSample":...}}`; timeout duration is 1 minute. `deviceType` strings: `WoKeypad`, `WoKeypadTouch`, `Keypad Vision`, `Keypad Vision Pro`. Source: `keypad.md`, `keypad-touch.md`, `keypad-vision.md`, `keypad-vision-pro.md`. A contributor observed real payloads in the AP region that also include `keyName` and `battery` (undocumented): https://github.com/OpenWonderLabs/SwitchBotAPI/issues/345 (comment 2026-06-22); open PR confirming the same: https://github.com/OpenWonderLabs/SwitchBotAPI/pull/509

## 2.4 Webhook events for lock / keypad (guest-entry detection)

| Event | Detail | Source |
|---|---|---|
| Lock state change (Lock, Lock Pro, Lock Ultra, Lock Vision...) | `changeReport` with `lockState` (`LOCKED`, `UNLOCKED`, `JAMMED`), `battery`, `timeOfSample`, `deviceMac`; observed payloads also carry `doorState`. | `devices/locks-security/lock-pro.md`; PR https://github.com/OpenWonderLabs/SwitchBotAPI/pull/509 ; issue https://github.com/OpenWonderLabs/SwitchBotAPI/issues/477 |
| Keypad create/delete result | As in 2.3. | `keypad.md` |
| Keypad "code used" / who unlocked | **Not available.** Feature requests open since 2022: https://github.com/OpenWonderLabs/SwitchBotAPI/issues/143 , https://github.com/OpenWonderLabs/SwitchBotAPI/issues/338 , https://github.com/OpenWonderLabs/SwitchBotAPI/issues/477 . A controlled test (Lock Pro + Keypad Vision Pro, 2026-08-09) found valid PIN, fingerprint, app, manual turn and physical key all produce the same generic `UNLOCKED` report; an invalid PIN produces no event; the keypad lock button gives only a generic `LOCKED` report. | issue #477 comments |

So "guest has entered" can only be inferred from an `UNLOCKED` lock event (any method), not attributed to the guest's code.

## 2.5 Reliability caveats (all from the official issue tracker, open at time of reading)

- Async with no guaranteed callback: `statusCode: 100` returned but three outcomes seen: success webhook after about a minute, `timeout` webhook, or nothing and no passcode even after 3 hours (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/345).
- Keypad create/delete webhooks never arrive in some setups (EU/Germany report June 2026 with Lock Ultra + Keypad Touch + Hub Mini 2; lock `LOCKED` events arrive, `UNLOCKED` "often does not"), while AP-region users do receive them (issue #345 comments; also https://github.com/OpenWonderLabs/SwitchBotAPI/issues/353 and https://github.com/OpenWonderLabs/SwitchBotAPI/issues/361).
- Codes reported as created (success webhook, visible in app) but not accepted at the keypad: https://github.com/OpenWonderLabs/SwitchBotAPI/issues/315 (closed by the stale bot on 2026-10-17, not resolved).
- **deleteKey can return success without deleting.** Keypad Touch: code stays in the app and "can still be used to unlock the door" (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/466 ; maintainer-side comment: "the backend only confirms that the command has been sent"). Expired codes: 150 delete commands per night all returned 100 and 149 keys were still listed the next night; of 176 tracked deletions in the 2026-10 follow-up, 159 were still present after three resends (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/498). Design consequence: always create `timeLimit` codes with a hard `endTime` so they self-expire; treat delete as best effort and verify via `keyList`.
- Errors on some models: Keypad Vision status/command returned 190 `convertToStatus` (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/408, open); "Device is not bound to a hub" reported on createKey (comment in #315).
- Sudden auth failures: valid token/secret returning `Unauthorized` from 2026-10-13 (https://github.com/OpenWonderLabs/SwitchBotAPI/issues/517, open, cause unknown).
- Documentation drift: an open PR documents mismatches between the docs and real device responses (https://github.com/OpenWonderLabs/SwitchBotAPI/pull/509).
- Commercial-use clause in the README (see 2.1).

## 2.6 Recommended flow (3-5 lines)
1. One-time: register webhook (`setupWebhook`, HTTPS endpoint in the Next.js app).
2. On booking confirm: `createKey` with `type: "timeLimit"`, `name: <bookingId>`, `password`: 6-12 digits, `startTime`/`endTime` in Unix seconds covering the stay.
3. Wait for the `createKey` webhook (`result: success`), then `GET /v1.1/devices`, find the keypad's `keyList` entry whose `name` equals the booking id and store its `id`. Fall back to polling `keyList` if no webhook arrives; alert the host if the code is still missing after a few minutes.
4. On cancel/checkout: `deleteKey` with that `id`, then re-read `keyList` to confirm; rely on `endTime` expiry as the real guarantee.

---

# Source index (primary unless stated)
- Tourism Act text: https://transition-pathways.europa.eu/system/files/2024-10/zakon_tourism_2024-05.pdf ; official portal https://parliament.bg/bg/laws/ID/14039
- Foreigners Act (Art. 28): https://www.mfa.bg/upload/138160/%D0%97%D0%B0%D0%BA%D0%BE%D0%BD%20%D0%B7%D0%B0%20%D1%87%D1%83%D0%B6%D0%B4%D0%B5%D0%BD%D1%86%D0%B8%D1%82%D0%B5%20%D0%B2%20%D0%A0%D0%B5%D0%BF%D1%83%D0%B1%D0%BB%D0%B8%D0%BA%D0%B0%20%D0%91%D1%8A%D0%BB%D0%B3%D0%B0%D1%80%D0%B8%D1%8F.pdf
- Local Taxes and Fees Act (2022 consolidation): https://web.archive.org/web/20220120211545if_/https://www.minfin.bg/upload/46885/ZAKON_za_mestnite_danyci_i_taksi.pdf
- Ministry of Tourism, ЕСТИ section (archived): https://web.archive.org/web/20241212075447/https://www.tourism.government.bg/bg/kategorii/edinnata-sistema-za-turisticheska-informaciya
- Interface description PDF (archived): https://web.archive.org/web/20250125185904if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf
- Submitter guide and СРН guide (archived): https://web.archive.org/web/20241109012834if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_podateli_na_informaciya.pdf and https://web.archive.org/web/20241109012834if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-03/rukovodstvo_za_potrebitelite_na_srn.pdf
- МЕУ RegiX page (archived): https://web.archive.org/web/20240217101940/https://e-gov.bg/wps/portal/agency/about-us/administration-service/info-administrations/info-integration/regix ; RegiX info portal: https://info-regix.egov.bg/public
- SwitchBot repo: https://github.com/OpenWonderLabs/SwitchBotAPI ; keypad docs: https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/locks-security/keypad.md
- SwitchBot support (archived): https://web.archive.org/web/20250710111401/https://support.switch-bot.com/hc/en-us/articles/13280021958423-Is-It-Possible-to-Add-the-Password-for-SwitchBot-Keypad-Touch-Remotely
- Secondary vendor sources (labelled in text): Chekin, Clock, ChargeAutomation, RentAssist, BnB Manager.
