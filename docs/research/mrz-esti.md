# Research: MRZ scanning in a mobile browser, mapped to ЕСТИ fields

Researched 2026-11-22. Builds on [esti-switchbot.md](esti-switchbot.md) (ЕСТИ fields and CSV format).

Conventions:
- Every claim has a source URL beside it.
- UNCONFIRMED = I could not confirm it from a primary source. Secondary sources are labelled.
- "Measured" = I ran it myself on 2026-11-22. Package files came from the npm registry and model files from GitHub. OCR ran in Node 26 on macOS (desktop).
- Access notes: `consilium.europa.eu/prado` and `eur-lex.europa.eu` refused my requests (403 / empty 202). I used an Internet Archive copy of PRADO and Council register copies of the EU texts. The ЕСТИ PDFs are Internet Archive copies of the Ministry URLs, as in the earlier note.

---

## 0. Bottom line

| Question | Answer |
|---|---|
| Smallest accurate stack | **tesseract.js 7.0.0** (Apache-2.0) with its self-hosted LSTM-only WASM core, plus the **Doubango `mrz.traineddata` (tessdata_fast, BSD-3-Clause)**, plus the **`mrz` 5.0.2 parser (MIT)**, plus our own small capture UI. A device downloads about **2.8 MB gzip** before its first scan: 1.46 MB core, 1.31 MB model and about 52 KB of JS. After that the files are cached. Load them only on the scan step, never in the main bundle. |
| Capture | The default is `<input type="file" accept="image/*" capture="environment">`. It opens the native camera and returns a full-resolution, autofocused still. It works on iOS Safari 10+ and Chrome Android 25+. A live `getUserMedia` scanner with a guide box is an optional upgrade. |
| Bulgarian ID card (2010 and 2024 models) | ICAO TD1 (3 × 30). **ЕГН = optional data on line 2, positions 19-28.** The document number is on line 1, positions 6-14. Verified on Ministry of Interior specimens and parsed as valid by `mrz`. |
| Bulgarian passport | ICAO TD3 (2 × 44). **ЕГН = personal number on line 2, positions 29-42.** It has its own check digit at position 43. |
| Pre-fill vs type | We can pre-fill: Latin names for foreigners, birth date, sex (M/F), document type, document number, issuing country (after converting alpha-3 to alpha-2) and ЕГН. The guest must type or confirm: **Cyrillic names for Bulgarians**, sex when the MRZ has `<` (German ID cards do), possibly truncated names, ЛНЧ, and everything for a driving licence. |
| Privacy | Everything can run on the device. OCR runs in a Web Worker (WASM) and the parser is pure JS. With self-hosted assets the page makes no request carrying image data. |

---

## 1. Browser MRZ options

### 1.1 tesseract.js and MRZ language data

| Item | Facts | Source |
|---|---|---|
| tesseract.js | v7.0.0 (2025-12-15), Apache-2.0, repo active (last push 2026-05-17). v7 adds a relaxed-SIMD build and is "~15-35%" faster than v6. Wraps a WASM port of Tesseract. The bundled core is built from Tesseract `5.1.0-288-g2a9c1` (string found in the WASM). | https://github.com/naptha/tesseract.js/releases/tag/v7.0.0 ; https://www.npmjs.com/package/tesseract.js-core |
| Core build chosen at runtime | `getCore.js` feature-detects and picks `relaxedsimd`, then `simd`, then plain. It uses `-lstm` builds when legacy is not requested. Default `corePath` is jsDelivr, so **set `corePath`, `workerPath` and `langPath` to our own origin.** | https://github.com/naptha/tesseract.js/blob/master/src/worker-script/browser/getCore.js ; https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md |
| Language data loading | `langPath + lang + '.traineddata.gz'`, `gzip: true` by default, cached in IndexedDB (`cacheMethod: 'write'`). "Init only" parameters such as `load_system_dawg` go in the `config` argument of `createWorker`. | https://github.com/naptha/tesseract.js/blob/master/docs/api.md |
| Image inputs | bmp, jpg, png, pbm, webp, gif. In the browser it takes File, Blob, `img` or `canvas`. HEIC is not listed, so always draw the photo to a canvas first. | https://github.com/naptha/tesseract.js/blob/master/docs/image-format.md |
| Whitelist with LSTM | Supported since Tesseract 4.1.0: "Implemented support for whitelist/blacklist in LSTM engine." | https://tesseract-ocr.github.io/tessdoc/ReleaseNotes.html |

MRZ `.traineddata` files that exist (sizes measured):

| File | Raw | gzip -9 | Licence | Training | Source |
|---|---|---|---|---|---|
| Doubango `tessdata_fast/mrz.traineddata` | 1,452,847 B | 1,313,129 B | BSD-3-Clause (redistribution must keep the copyright notice) | "more than 7 thousands images ... from Google image augmented with few synthetic data". Last commit 2020 (no changes since). | https://github.com/DoubangoTelecom/tesseractMRZ |
| Doubango `tessdata_best/mrz.traineddata` | 11,396,382 B | n/m | BSD-3-Clause | float model, same data | same |
| Shreeshrii `ocrb_int.traineddata` | 1,453,578 B | 1,313,529 B | Apache-2.0 (LICENSE added 2026-11-14) | "proof of concept", fine-tuned from `tessdata_best/eng` on synthetic text in 3 OCR-B fonts (2019) | https://github.com/Shreeshrii/tessdata_ocrb |
| Shreeshrii `ocrb.traineddata` | 11,397,113 B | n/m | Apache-2.0 | float version | same |

Measured: the `mrz.traineddata.gz` shipped inside `web-mrz-reader` is **byte-identical** (same SHA-256 after gunzip) to Doubango's `tessdata_fast/mrz.traineddata`.

Measured core sizes for tesseract.js-core 7.0.0. A device downloads only one of these:

| File | Raw | gzip -9 | brotli -q11 |
|---|---|---|---|
| `tesseract-core-simd-lstm.wasm.js` (WASM inlined) | 3,899,472 B | 1,461,552 B | 1,121,440 B |
| `tesseract-core-relaxedsimd-lstm.wasm.js` | 3,905,767 B | 1,462,763 B | n/m |
| `tesseract.esm.min.js` / `worker.min.js` (tesseract.js 7.0.0) | 63,220 / 111,307 B | 10,615 / 33,625 B | n/m |
| `mrz` 5.0.2 bundled with esbuild, minified | 22,497 B | 7,878 B | n/m |

### 1.2 Dedicated open-source web MRZ scanners

| Name | Status / licence / size | Verdict | Source |
|---|---|---|---|
| `web-mrz-reader` (eringen) | v2.0.3, 2026-09-23, 11 stars. Licence: `ISC` in package.json, but **no LICENSE file in the repo** (GitHub shows none). It bundles the Doubango BSD model without the notice. Peer dependency `tesseract.js ^5.1.1`. Has a `postinstall` script. npm package is 37.6 MB unpacked. Features: camera, `scanRegion` crop, `autoScan` emits only when every check digit passes, one OCR job in flight, pauses while the tab is hidden. | Do not depend on it (licence, old tesseract.js, postinstall). Copy its ideas. | https://github.com/eringen/web-mrz-reader ; https://www.npmjs.com/package/web-mrz-reader |
| `@mrbilit/mrz-scanner` (+ `-ocr`, `-detection`) | v2.0.2, Aug 2026. **AGPL-3.0-or-later.** Pipeline: image-js detection, then an ONNX CNN via `onnxruntime-web`. Fork of alsenet-labs. | Avoid for SaaS (AGPL network clause; heavy ONNX runtime). | https://www.npmjs.com/package/@mrbilit/mrz-scanner |
| `mrz-scanner` (alsenet-labs) | v1.2.3, 2019, AGPL-3.0, 59 MB unpacked. | Avoid (stale, AGPL). | https://github.com/alsenet-labs/mrz-scanner |
| `mrz-detection` (image-js) | v0.4.1, MIT, repo last push 2022, old deps (`image-js` 0.21, libsvm-js). | Stale. Do not use. | https://github.com/image-js/mrz-detection |
| `@solidus-network/id-extract` | v0.1.0, 2026-07, Apache-2.0. Wraps `mrz` 5.0.2, `tesseract.js` 7 and zxing-wasm. Returns fields only when the check digits pass. | Too new to depend on. Same building blocks as our stack. | https://www.npmjs.com/package/@solidus-network/id-extract |
| `tesseract-mrz` (DaanVanVugt) | GPL-3.0, 2017 demo. | Avoid. | https://github.com/DaanVanVugt/tesseract-mrz |

### 1.3 The `mrz` parser (cheminfo / Zakodium)

| Point | Detail | Source |
|---|---|---|
| Version / licence / activity | 5.0.2 (2026-03-11), MIT, ESM-only since 5.0.0, last push 2026-08-20. | https://github.com/cheminfo/mrz ; CHANGELOG.md in the repo |
| Formats | `TD1`, `TD2`, `TD3`, `SWISS_DRIVING_LICENSE`, `FRENCH_NATIONAL_ID`, and `FRENCH_DRIVING_LICENSE` (in `src/formats.ts`; the README omits it). No MRV-A/B visa format. | https://github.com/cheminfo/mrz/blob/main/src/formats.ts |
| Check digits | ICAO 7-3-1 mod 10 (`src/parsers/check.ts`). Validates the document number, birth, expiry, personal number (TD3) and composite digits. Handles TD1 document numbers longer than 9 characters (filler in position 15, overflow into optional data), with both computation variants (fixed in 5.0.1 and 5.0.2). | https://github.com/cheminfo/mrz/blob/main/src/parsers/check.ts ; `src/parsers/parseDocumentNumberCheckDigit.ts` |
| Output | `result.format`, `result.valid` (all fields valid), `result.documentNumber`, `result.fields` and `result.details` (per-field `valid`, `error`, `line/start/end`, `autocorrect`). Fields: `documentCode, issuingState, documentNumber, optional1, birthDate, sex, expirationDate, nationality, optional2, compositeCheckDigit, lastName, firstName`. TD3 adds `personalNumber` and `personalNumberCheckDigit`. | README ; `src/parse/td1Fields.ts`, `td3Fields.ts` |
| Value shapes (measured) | `birthDate` / `expirationDate` = raw `YYMMDD` string (no century). `sex` = `male` / `female` / `nonspecified`. Names have `<` turned into spaces. `firstName` holds **all** given names ("SLAVINA GEORGIEVA"). Invalid fields become `null`. | measured |
| `autocorrect: true` | Fixes O→0 and similar in numeric or alphabetic fields and reports it in `details`. Measured: `95O801` → `950801`, valid. | README |
| States table | ISO alpha-3 plus ICAO extras (`D`, `EUE`, `GBD/GBN/GBO/GBS/GBP`, `RKS`, `UNO/UNA/UNK`, `XXA/XXB/XXC/XXX`...). It **rejects** ICAO's fictional `UTO`, so use real codes in tests. | `src/generated/states.ts` |

### 1.4 Paid SDKs (alternatives only)
Dynamsoft MRZ Scanner JS (`dynamsoft-mrz-scanner` 4.1.0, commercial licence), Scanbot Web SDK (`scanbot-web-sdk` 10.0.0, "Commercial"), Anyline Web SDK (`@anyline/anyline-js` 56.7.0), Microblink BlinkID (`@microblink/blinkid-in-browser-sdk` 6.13.3). Regula's MIT `document-reader-webclient` is a client for Regula's server, so the image leaves the device. Versions are from the npm registry on 2026-11-22. Prices and terms were not checked (UNCONFIRMED).

### 1.5 Recommended stack and settings

```ts
// lazy: only on the scan step
const { createWorker, OEM, PSM } = await import('tesseract.js');
const worker = await createWorker('mrz', OEM.LSTM_ONLY, {
  workerPath: '/ocr/worker.min.js', corePath: '/ocr/core/', langPath: '/ocr/lang',
  workerBlobURL: false,                       // same-origin worker, simpler CSP
}, { load_system_dawg: '0', load_freq_dawg: '0' });
await worker.setParameters({
  tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<',
  tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
});
// recognize(canvasCroppedToMrzBand) -> clean lines -> mrz.parse(lines, { autocorrect: true }) -> accept only result.valid
```

- Put all four `-lstm` and `relaxedsimd-lstm` core variants in `/ocr/core/`. Each device fetches one.
- Add the Doubango BSD-3 notice and the Apache-2.0 notice (tesseract.js) to a licences page.
- The JS and CSS budget in the web rules (< 300 KB gzip for an app page) cannot hold these assets. They must stay lazy and get cached for offline use by the service worker.

Measured on the specimens in §3: both MRZ models read the cropped MRZ of the BG ID 2024, BG ID 2010 and BG passport **with zero character errors**, and `mrz` reported `valid: true`. Each cropped OCR took 95-160 ms on a desktop. Uncropped full images took 380-690 ms, produced 3-4 junk lines and one name error (`IVANOVS` for `IVANOVA`). **Crop first.** These are clean scans. Real phone photos are harder (§2.3). Build a small test set of real photos before launch.

---

## 2. Camera capture on iOS Safari and Android Chrome

### 2.1 Options

| | `<input type="file" accept="image/*" capture="environment">` | `navigator.mediaDevices.getUserMedia` |
|---|---|---|
| Support | Chrome Android 25+, Safari iOS 10+, not on desktop (shows a file picker) | Chrome Android 53+, Safari iOS 11+. Secure context (HTTPS) required. |
| iOS home-screen PWA | works | Broken in standalone mode until **iOS 13.4** (fix reported in WebKit bug 185448 comments). The `<video>` element needs `playsinline` and `muted`. |
| Image quality | Native camera app: autofocus, exposure and full resolution. Best for OCR. | Video frames. Defaults can be low, so request `width: {ideal: 1920}`. Focus and torch are available only where `track.getCapabilities()` reports them. |
| UX | One shot. No guide box over the card. Guest retakes if the check digits fail. | Live guide box, auto-capture when the check digits pass. |
| Sources | https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture ; support versions from `@mdn/browser-compat-data` 8.1.10 (`html.elements.input.capture`) https://github.com/mdn/browser-compat-data | https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia ; BCD `api.MediaDevices.getUserMedia` ; https://bugs.webkit.org/show_bug.cgi?id=185448 ; https://bugs.webkit.org/show_bug.cgi?id=190831 (playsinline/muted needed for `play()`) ; https://webkit.org/blog/6784/new-video-policies-for-ios/ |

Other support data (BCD 8.1.10): WASM fixed-width SIMD on Chrome Android 91+ and Safari iOS 16.4+ (tesseract.js falls back to the non-SIMD build). `createImageBitmap` on iOS 15+. `OffscreenCanvas` on iOS 16.4+.

**Recommendation:** ship `<input capture>` first, because it is simplest and gives the sharpest image. Add the live `getUserMedia` scanner later as an enhancement, with the input kept as the fallback. Test both inside the Airbnb and Booking apps, because guests open our link from their inboxes. In-app browser behaviour is UNCONFIRMED. WKWebView `getUserMedia` arrived only around iOS 14.3, per WebKit bug comments: https://bugs.webkit.org/show_bug.cgi?id=208788 .

### 2.2 Chip reading
A web page cannot read the passport or ID chip: Web NFC handles NDEF messages only (Chrome Android). https://developer.mozilla.org/en-US/docs/Web/API/Web_NFC_API . So MRZ OCR is the limit for a web app.

### 2.3 Accuracy tips

1. **Crop to the MRZ band.** Show a guide: TD1 is the bottom third of the card back, TD3 the bottom two lines of the data page. Crop on a canvas, or pass `rectangle` to `recognize`. Measured effect: see §1.5.
2. **Scale.** The MRZ is OCR-B size 1 at a fixed 2.54 mm pitch (10 chars per inch) per ICAO 9303-3 §4.2 ( https://www.icao.int/sites/default/files/publications/DocSeries/9303_p3_cons_en.pdf ). Tesseract "works best ... at least 300 dpi" ( https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html ), which is about 30 px per character. So aim for a TD1 line of at least ~900 px and a TD3 line of at least ~1,300 px. Downscale bigger crops to save time. These pixel targets are my derivation.
3. **Grayscale and binarise.** Tesseract applies Otsu internally. Tesseract 5 adds adaptive Otsu and Sauvola through `thresholding_method` (same doc). For glare or guilloche backgrounds, apply an adaptive threshold on the canvas. Add about 10 px of white border and deskew (same doc).
4. **Tesseract settings:** LSTM only, PSM 6 (block) on the band or PSM 7 per line, whitelist `A-Z0-9<`, dictionaries off (same doc).
5. **Post-process:** remove spaces, uppercase, map look-alikes of `<` (`«`, `‹`, `(`) to `<`. Keep 2-3 lines that match `^[A-Z0-9<]{30}$` / `{36}` / `{44}`. Parse with `autocorrect: true` and accept only `result.valid`.
6. **Names have no check digit.** TD1 line 3 and the TD3 name field fall outside every check digit (ICAO 9303-5 §4.2.2, 9303-4 §4.2.2). In live mode, require two identical reads of the name line. Always make the guest confirm the names.
7. On laminated cards, tilt to avoid glare. Offer the torch only if `getCapabilities().torch` exists (practical tip, not verified on devices).

---

## 3. Document layouts

### 3.1 ICAO essentials (Doc 9303, Eighth Edition 2021)

| Point | Detail | Source |
|---|---|---|
| TD1 line 1 | 1-2 document code (`I`, `A` or `C` first), 3-5 issuing state, 6-14 document number, 15 check digit, 16-30 optional data. If the number is longer than 9 characters, position 15 holds `<` and the remaining characters plus a check digit open the optional field. | Part 5 §4.2.2.1, note j: https://www.icao.int/sites/default/files/publications/DocSeries/9303_p5_cons_en.pdf |
| TD1 line 2 | 1-6 birth date (YYMMDD), 7 check digit, 8 sex (`F`, `M`, `<` = unspecified), 9-14 expiry, 15 check digit, 16-18 nationality, 19-29 optional data, 30 composite check digit (covers line 1 positions 6-30 and line 2 positions 1-7, 9-15 and 19-29). | Part 5 §4.2.2.2 |
| TD1 line 3 | Name, 30 characters: `PRIMARY<<SECONDARY<NAMES`. If the name is too long it is truncated. **A letter in position 30 means "truncation may have occurred".** | Part 5 §4.2.2.3, §4.2.3 |
| TD3 | Line 1: 6-44 name (39 characters, same truncation rule at position 44). Line 2: 1-9 passport number, 10 check digit, 11-13 nationality, 14-19 birth date, 20 check digit, 21 sex, 22-27 expiry, 28 check digit, **29-42 personal number**, 43 its check digit, 44 composite. | Part 4 §4.2.2: https://www.icao.int/sites/default/files/publications/DocSeries/9303_p4_cons_en.pdf |
| Dates | YYMMDD. Unknown parts of a birth date are `<`. | Part 3 §4.8 |
| Country codes | ISO 3166-1 alpha-3, plus exceptions. **Germany = `D`** (2-letter `DE`). Kosovo `RKS`. `EUE` (EU), `UNO/UNA/UNK`, `XXA/XXB/XXC/XXX` (stateless, refugee, unspecified). | Part 3 §5 |
| Characters | MRZ uses A-Z, 0-9 and `<` only. Hyphen → `<`. Apostrophe dropped. Recommended transliterations: Ä → AE or A, Ö → OE or O, Ü → UE, UXX or U, Ø → OE, ß → SS. The Cyrillic table gives Щ → SHCH "except Bulgarian = SHT". | Part 3 §6 |

### 3.2 Bulgarian ID card

| Model | MRZ (Ministry specimen, read from the image) | Parsed by `mrz` 5.0.2 | Source |
|---|---|---|---|
| 2024 model (PRADO BGR-BO-03001, first issued 17.06.2024) | `IDBGRAA00000000<<<<<<<<<<<<<<<` / `9508015F3406175BGR9508010133<0` / `IVANOVA<<SLAVINA<GEORGIEVA<<<<` | TD1, `valid: true`, documentNumber `AA0000000`, **optional2 `9508010133` = ЕГН**, firstName `SLAVINA GEORGIEVA` | Image "Bulgarian Identity card - back (2024)", author: Ministry of Interior, public domain: https://commons.wikimedia.org/wiki/File:Bulgarian_Identity_card_-_back_(2024).png ; PRADO page (403 for me): https://www.consilium.europa.eu/prado/en/BGR-BO-03001/index.html |
| 2010 model (PRADO BGR-BO-02001, first issued 29.03.2010, still listed valid) | `IDBGR6000000002<<<<<<<<<<<<<<<` / `8508018F1908011BGR8508010133<1` / `IVANOVA<<MARITSA<RADNEVA<<<<<<` | TD1, valid, documentNumber `600000000` (PRADO: numbering `NNNNNNNNN`), optional2 = ЕГН | https://commons.wikimedia.org/wiki/File:Bulgarian_identity_card_back.png ; PRADO (archived 2026-05-19): http://web.archive.org/web/20260519211130/https://www.consilium.europa.eu/prado/en/BGR-BO-02001/index.html |

Conclusions:
- ЕГН = TD1 line 2, positions 19-28. Position 29 is `<`. It is covered by the composite check digit, not by a check digit of its own.
- The MRZ secondary identifier of a Bulgarian holds **име + презиме** (given name plus father's name). Long three-part names can be truncated at 30 characters.
- Line 1 optional data is empty on both specimens.
- 2010 card: PRADO lists validity from age 14 (4 years for ages 14-18), so younger children may have no ID card.
- The specimen ЕГН `…0133` fails the ЕГН checksum. That is normal for a specimen, so test with real or generated numbers.

### 3.3 Bulgarian passport (2010 specimen)
`P<BGRIVANOVA<<MARITSA<RADNEVA<<<<<<<<<<<<<<<` / `3000000001BGR8508018F15032098508010133<<<<54`. TD3, `valid: true`, `personalNumber` = `8508010133` (ЕГН, positions 29-42, check digit `5`). The data page also shows the names in both Cyrillic and Latin, and the field "05.ЕГН / Personal identifying number". Source: https://commons.wikimedia.org/wiki/File:Bulgaria_passport_data_page_sample.jpg (author: Government of Bulgaria, public domain). Newer passport models: UNCONFIRMED, assumed to use the same field.

### 3.4 EU ID cards
- ID cards must be ID-1 size and carry an MRZ based on ICAO 9303. Data elements follow **part 5 (TD1)**, but "the designation of a person's gender shall be optional". Regulation (EU) 2019/1157 Art. 3(1)-(2), adopted text: https://data.consilium.europa.eu/doc/document/PE-70-2019-INIT/en/pdf . The CJEU (C-61/22) invalidated it on its legal basis, and **Council Regulation (EU) 2025/1208** re-enacted it: https://eur-lex.europa.eu/eli/reg/2025/1208/oj/eng (text with dates: https://data.consilium.europa.eu/doc/document/ST-8375-2025-INIT/en/pdf ).
- Phase-out (Art. 5): cards without a functional MRZ or below ICAO part 2 security ceased to be valid **by 3 Aug 2026**. Other non-compliant cards end by 3 Aug 2031. A "functional MRZ" may also be a non-ICAO MRZ notified by the issuing state, such as the old French 2 × 36 card, which `mrz` parses as `FRENCH_NATIONAL_ID`. So in practice every valid EU ID card now has a machine-readable zone.
- **German ID card:** the specimen MRZ has `D` as issuing state and nationality and **`<` as sex**: `IDD<<T220001293…` / `6408125<2010315D<<<<…4` / `MUSTERMANN<<ERIKA…`. Parsed as valid, with `sex: nonspecified`. https://commons.wikimedia.org/wiki/File:Mustermann_Deutscher_Personalausweis_(2010)_R%C3%BCckseite.jpg . Whether the 2021+ model also uses `<` is UNCONFIRMED (likely, since gender is optional).
- EU driving licences have no ICAO MRZ. `mrz` parses only the Swiss and French licence formats.

---

## 4. Field mapping MRZ → ЕСТИ CSV

The ЕСТИ CSV spec is in the interface PDF §2: https://web.archive.org/web/20250125185904if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf

| ЕСТИ column (rule) | MRZ source | Pre-fill? | Notes |
|---|---|---|---|
| `IdentityNumber` (ЕГН/ЛНЧ, max 10; **mandatory if citizenship is Bulgarian**; a foreigner registered with МВР gives the ЛНЧ) | BG ID: `optional2` (TD1 line 2, positions 19-28). BG passport: `personalNumber` (TD3 line 2, positions 29-42) | Yes, **only when nationality = BGR** | Check: 10 digits plus the ЕГН checksum (weights 2,4,8,5,10,9,7,3,6; sum mod 11 mod 10), as a soft warning. Checksum source (secondary): python-stdnum https://arthurdejong.org/git/python-stdnum/tree/stdnum/bg/egn.py . Never copy a foreign personal number here. Foreign residents type the ЛНЧ. |
| `FirstName` (mandatory column, max 150) | secondary identifier | Foreigners: yes (Latin). **Bulgarians: no (Cyrillic)** | BG: the first token of the secondary identifier. Foreigners: put all given names here (my recommendation). |
| `MiddleName` ("бащино име", optional) | BG: second token of the secondary identifier | BG: no (Cyrillic). Show the Latin as a hint. | Foreigners: leave empty. |
| `LastName` (mandatory, max 150) | primary identifier | Foreigners: yes. BG: no (Cyrillic) | |
| `BirthDate` `DD.MM.YYYY` | `birthDate` YYMMDD | Yes | Century: for BG, take it from the ЕГН month (+40 = 2000s, +20 = 1800s). For others: YY > current YY means 19YY, else 20YY. Guest confirms. A `<` in the date: ask. |
| `GenderTypeCode` `M`/`F` | `sex` | Only if M/F | `<` (German ID cards, optional under the EU rules): **ask the guest**. ЕСТИ has no X value. |
| `IdentityDocumentTypeCode` `ICA`/`PAS`/`DRL` (mandatory column) | `documentCode` | Yes | `P…` → PAS. TD1/TD2 `I…`, `A…`, `C…` → ICA (flag `IR`/`AR`-style residence documents for host review, UNCONFIRMED how ЕСТИ wants them). French/Swiss licence → DRL. `V…` (visa) → reject. |
| `IdentityDocumentNumber` (max 20; mandatory for a foreigner without ЛНЧ) | `result.documentNumber` (handles TD1 overflow) | Yes | |
| `IdentityDocumentCountryCode` (**ISO 3166-1 alpha-2**, mandatory) | `issuingState` (alpha-3) | Yes, through a static alpha-3 → alpha-2 table (about 250 rows, a few KB; no need for `i18n-iso-countries`, 624 KB) | `D` → `DE`. `GRC` → `GR` (not EU's `EL`). `GBR` → `GB`. `RKS` (Kosovo has no ISO alpha-2; `XK` is user-assigned), `EUE`, `UN*`, `X**` → manual entry by the host. Germany's `D` is in the ICAO table (Part 3 §5). |
| citizenship (**no CSV column**; the register template and web form have it) | `nationality` | Store it | Drives the rules: BGR means ЕГН and Cyrillic names; EU/EEA/CH vs others sets which fields the law requires. Excel template: https://web.archive.org/web/20241109010832if_/https://www.tourism.government.bg/sites/tourism.government.bg/files/documents/2019-06/obrazec_za_eksel.pdf |
| `AccomodationPlaceUin`, `AccomodationRegisterUin`, `RegistrationDate`, `Floor`, `Room`, `CheckInDate`, `CheckOutDate`, `TouristPackage`, `AvgNightPrice`, `RegistrationTypeCode` | none | From the booking and settings | |

### 4.1 Names
- **Cyrillic for Bulgarians.** The register template says the names are "за български граждани - на кирилица, за чужденци - на латиница, съгласно националния документ за самоличност" (Cyrillic for Bulgarians, Latin per the national document for foreigners). The CSV spec itself names no script. Whether ЕСТИ rejects Latin names for Bulgarians is UNCONFIRMED.
- **Turning the MRZ back into Cyrillic is ambiguous.** Bulgarian documents use the national table, not ICAO's: Правилник за издаване на българските лични документи Art. 2(1) and Annex 1 (consolidated copy, current to DV 109/2025: https://kik-info.com/normativna-baza/pravilnici/0X2135663268/ ). The table maps Ж→ZH, Й→Y, Х→H, Ц→TS, Ч→CH, Ш→SH, Щ→SHT, **Ъ→A**, Ь→Y, Ю→YU, Я→YA, and a final "ия"→IA. In reverse, A can be А or Ъ (PETAR = ПЕТЪР), Y can be Й or Ь, TS can be Ц or ТС, SHT can be Щ or ШТ. Art. 2(2) also lets citizens choose a non-standard Latin spelling. So a reverse transliteration can only be a suggestion. **Recommendation:** for BGR, require Cyrillic name fields. Pre-fill them with a suggestion, mark ambiguous letters, and require explicit confirmation. Use the Latin MRZ names only as a hint.
- **Truncation:** if the last name-field character (TD1 position 30, TD3 position 44) is a letter, show "check your full name as printed". Long Bulgarian three-part names hit the 30-character limit.
- **Foreign spellings:** the MRZ drops diacritics, turns hyphens into spaces and removes apostrophes (`MÜLLER` → `MUELLER`, `ANNE-MARIE` → `ANNE MARIE`). The ЕСТИ template asks for the name "per the national document", so let the guest correct it to the printed spelling. Whether ЕСТИ accepts diacritics: UNCONFIRMED.

---

## 5. Privacy: can it all run on the device?

Yes.
- tesseract.js runs Tesseract as WASM inside a Web Worker on the page's own image. The only network calls fetch the worker, core and model files. Point them at our origin (`workerPath`, `corePath`, `langPath`). Otherwise they default to jsDelivr, which still receives no image but gets the visitor's IP address. https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md
- `mrz` is a pure parsing function with no I/O. https://github.com/cheminfo/mrz
- The IndexedDB cache holds only the model.
- Enforce it with a page CSP: `connect-src 'self'`; `worker-src 'self'` with `workerBlobURL: false`. The core likely needs `'wasm-unsafe-eval'` (UNCONFIRMED; test).
- `<input capture>`: the `File` stays in memory unless a form submits it. Keep the input outside any submitted form, clear `input.value`, and clear the canvases after parsing.
- Store only the parsed ЕСТИ fields (already decided: encrypted, no ID photo). Do not store the raw MRZ, expiry date or optional data, except the ЕГН for Bulgarians.
- Keep the MRZ text out of error reporting: scrub Sentry events and keep session replay off the scan screen.

---

## 6. UNCONFIRMED list
- The PRADO page of the 2024 BG ID card (403). The layout comes from the Ministry specimen image.
- Whether every 2024 BG ID number is 2 letters + 7 digits (the specimen shows `AA0000000`).
- The MRZ of BG passports issued after 2024. The MRZ of Bulgarian residence documents (where the ЛНЧ sits).
- How ЕСТИ wants Kosovo, EU laissez-passer, UN and stateless documents coded. Whether ЕСТИ accepts residence permits as `ICA`.
- Whether ЕСТИ accepts Latin names for Bulgarians or diacritics for foreigners.
- Sex field on German ID cards from 2021 on.
- OCR speed and accuracy on real phones, which I measured only on desktop and specimens.
- Camera behaviour inside the Airbnb and Booking in-app browsers.
- Exact CSP needs of tesseract.js 7 (`wasm-unsafe-eval`, worker source).
- `web-mrz-reader` licence status (ISC claim without a LICENSE file; the bundled model's BSD notice is missing).

## Source index
- ICAO Doc 9303 (8th ed. 2021) Part 3: https://www.icao.int/sites/default/files/publications/DocSeries/9303_p3_cons_en.pdf ; Part 4: https://www.icao.int/sites/default/files/publications/DocSeries/9303_p4_cons_en.pdf ; Part 5: https://www.icao.int/sites/default/files/publications/DocSeries/9303_p5_cons_en.pdf
- tesseract.js: https://github.com/naptha/tesseract.js (docs/api.md, docs/local-installation.md, docs/image-format.md, src/worker-script/browser/getCore.js) ; core: https://www.npmjs.com/package/tesseract.js-core ; Tesseract docs: https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html , https://tesseract-ocr.github.io/tessdoc/ReleaseNotes.html
- Models: https://github.com/DoubangoTelecom/tesseractMRZ ; https://github.com/Shreeshrii/tessdata_ocrb
- Parser: https://github.com/cheminfo/mrz ; https://www.npmjs.com/package/mrz
- Other scanners: https://github.com/eringen/web-mrz-reader ; https://www.npmjs.com/package/@mrbilit/mrz-scanner ; https://github.com/alsenet-labs/mrz-scanner ; https://github.com/image-js/mrz-detection ; https://www.npmjs.com/package/@solidus-network/id-extract ; https://github.com/DaanVanVugt/tesseract-mrz
- Browser support: https://github.com/mdn/browser-compat-data (v8.1.10) ; https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture ; https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia ; https://bugs.webkit.org/show_bug.cgi?id=185448 ; https://bugs.webkit.org/show_bug.cgi?id=190831 ; https://bugs.webkit.org/show_bug.cgi?id=208788 ; https://webkit.org/blog/6784/new-video-policies-for-ios/ ; https://developer.mozilla.org/en-US/docs/Web/API/Web_NFC_API
- Bulgarian specimens (Ministry of Interior / Government of Bulgaria, public domain): https://commons.wikimedia.org/wiki/File:Bulgarian_Identity_card_-_back_(2024).png ; https://commons.wikimedia.org/wiki/File:Bulgarian_identity_card_back.png ; https://commons.wikimedia.org/wiki/File:Bulgaria_passport_data_page_sample.jpg
- PRADO: https://www.consilium.europa.eu/prado/en/BGR-BO-03001/index.html ; http://web.archive.org/web/20260519211130/https://www.consilium.europa.eu/prado/en/BGR-BO-02001/index.html
- ПИБЛД (transliteration Annex 1): https://kik-info.com/normativna-baza/pravilnici/0X2135663268/ (consolidated copy; the official text is in Държавен вестник)
- ЕСТИ interface PDF and register template: see §4 links
- EU ID card rules: https://data.consilium.europa.eu/doc/document/PE-70-2019-INIT/en/pdf ; https://eur-lex.europa.eu/eli/reg/2025/1208/oj/eng ; https://data.consilium.europa.eu/doc/document/ST-8375-2025-INIT/en/pdf
- German ID specimen: https://commons.wikimedia.org/wiki/File:Mustermann_Deutscher_Personalausweis_(2010)_R%C3%BCckseite.jpg
