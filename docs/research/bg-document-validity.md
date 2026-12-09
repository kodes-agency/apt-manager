# Research: Bulgarian ID card and passport validity, for working out the date of issue (2026-12-07)

The code lines (MRZ) hold the expiry date but not the date of issue. ЕСТИ data has needed the date of issue for
Bulgarian, EU/EEA/Swiss and OECD citizens since 01.10.2025 ([esti-2026-update.md](esti-2026-update.md)). The law
sets a document's validity in years from the date of issue, by the holder's age, so the date of issue can be worked
back from the expiry date. The spike applies these rules in `spikes/mrz-scan/src/issue-date.js` (in git history; now in `src/modules/mrz/`)
([decision 77](../decisions.md#changes-after-the-mrz-spike-2026-12-07)).

Marks:
- **[P]** read in the official text.
- **[S]** read on an official specimen.
- **[2]** search snippet or news only. PRADO, EUR-Lex and web.archive refused direct fetches.
- **[I]** inference.

## 1. Rules

| Document | Age when applying | Validity | Legal basis | Issued |
|---|---|---|---|---|
| ID card | 14–17 | 4 years | ЗБЛД чл. 30, ал. 2 (original text, ДВ 93/1998, in force 01.04.1999) [P] | until 16.06.2024 |
| ID card | 18–57 | 10 years | same | until 16.06.2024 |
| ID card | 58 and over | no end date (безсрочна) | same | until 16.06.2024 |
| ID card | 14–17 | 4 years | Правилник § 11 (ДВ 46/2024); ЗБЛД чл. 30, ал. 1 (ДВ 52/2025) [P] | from 17.06.2024 |
| ID card | 18 and over, 58–69 included | 10 years | same | from 17.06.2024 |
| ID card | 70 and over | 10 years, or 30 years on request (always 30 if applied for but not issued by 16.06.2024) | § 11, ал. 1–2; чл. 30, ал. 1 [P] | from 17.06.2024 |
| ID card | any, fingerprints temporarily impossible | 12 months | § 11, ал. 1; чл. 30, ал. 2 [P] | from 17.06.2024 |
| ID card | under 14 | none: the duty to hold a card starts at 14 (чл. 29, ал. 1), and the law has no card for younger children [P] | | |
| Passport | any | 5 years | чл. 36, ал. 1 (original) [P]; kept at 5 years by § 25, ал. 1 ПЗР, ДВ 65/2023 [P] | always |
| Passport | 18 and over | 5 or 10 years, as asked; under 18 always 5 | чл. 36, ал. 1 (ДВ 58/2019) [P] | new model BGR-AO-03001, from about 27.04.2026 [2] |
| Passport | fingerprints temporarily impossible | up to 12 months | чл. 36, ал. 3 (ДВ 82/2009) [P] | |

The cap on old cards: "Личните карти, които не отговарят на изискванията на Регламент (ЕС) 2019/1157, включително
издадените след 2 август 2021 г., са със срок на валидност до 2 август 2031 г., ако срокът им на валидност не е изтекъл
преди това" (§ 24, ал. 2 ПЗР, ДВ 65/2023) [P].

Texts:
- ЗБЛД чл. 30, 1999–2025: „Срочни лични карти се издават на лица от 14- до 18-годишна възраст със срок на валидност
  4 години и на лица от 18- до 58-годишна възраст със срок на валидност 10 години. На лицата, навършили 58-годишна
  възраст, се издават безсрочни лични карти."
- ЗБЛД чл. 30, ал. 1 now: „Лична карта на българските граждани от 14- до 18-годишна възраст се издава със срок на
  валидност 4 години, а на навършилите 18-годишна възраст – със срок на валидност 10 години. На лицата, навършили
  70-годишна възраст, може да се издаде лична карта със срок на валидност 30 години."
- ЗБЛД чл. 36, ал. 1 now: „…5 или 10 години съгласно заявения от лицето срок. На лицата до 18-годишна възраст се
  издават паспорти със срок на валидност 5 години."

The 2025 change to чл. 30 wrote into the law what the Правилник had applied since 17.06.2024.

## 2. How the dates are counted

- **Same calendar day [S].** All three public specimens match:
  - 2010 ID card: issued 01.08.2009, MRZ expiry 190801.
  - 2024 ID card: issued 17.06.2024, expiry 17.06.2034.
  - 2010 passport: issued 20.03.2010, expiry 20.03.2015.
- **No rule for 29 February.** Neither the ЗБЛД nor the Правилник says how validity is counted. By ЗЗД чл. 72, an
  issue on 29.02 would expire on 28.02 [I]. The spike therefore offers both 28.02 and 29.02, or 29.02 and 01.03.
- **Age on the application day [I].**
  - The law has no explicit rule. The Правилник, чл. 16, ал. 2, says documents are issued „съобразно данните на
    заявителя към момента на подаване на заявлението“, and the 30-year choice is made on the application form [P].
  - A document is issued at most 30 days after the application, or 45 at a consulate (90 before 2019; ЗБЛД чл. 31,
    ал. 4–5) [P]. The spike lets an age band fit if it covers the holder at any point in the 90 days before the
    date of issue.
- **The regime is set by the issue date [P].** § 11 covers cards issued from 17.06.2024, including applications still
  pending then.
- **Telling the card models apart [S].** The 2010 model numbers have 9 digits; the 2024 model numbers have 2 letters
  and 7 digits. The spike does not use this.

## 3. What the spike does with it

- Lists the ID card (MRZ code `ID`) and passport (`P`) rules above, for holders whose MRZ nationality is `BGR`.
  Residence permits (`IR`…), diplomatic and service passports, and all foreign documents are not listed: the guest
  types their date of issue.
- **ID cards expiring on 02.08.2031 give no date.** A 2010-model card issued from 31.07.2023 may carry that capped
  date instead of 10 years (open point 2), and it could not be told from a card issued on 02.08.2021.
- **12-month documents are not listed.** They are issued only when fingerprints cannot be taken for the time being.
  Listing them would make every document in its last year ambiguous, since the 12-month candidate would then lie in
  the past. A guest with such a document gets a wrong pre-filled date and corrects it when confirming.

## 4. Open points

1. What the MRZ expiry field holds on the indefinite (58+) cards. No specimen was found, and ICAO 9303 defines no filler for a missing expiry. Regula's Document Reader SDK 8.3 (25.09.2025) fixed reading "the expiry of Bulgarian documents issued with no end date", so the field is likely non-standard [2]. If its check digit fails, the scanner will not capture these cards at all. **Test with a real card.**
2. Whether 2010-model cards issued 31.07.2023–16.06.2024 print 10 years or the capped 02.08.2031.
3. The in-force date of the new чл. 30 (about 30.06.2025, § 47 of the ЗИД ЗЧРБ, ДВ 52/2025). This changes nothing in practice: the Правилник already applied the same rules.
4. The 27.04.2026 start of 10-year passports [2]. If it was earlier, passports issued earlier with 10 years come out "unknown", never a wrong date.
5. The application-day rule and 29 February (section 2).

## Sources

- ЗБЛД current: https://lex.bg/laws/ldoc/2134424576 (same text at https://kik-info.com/normativna-baza/zakoni/0X2134424576/)
- ЗБЛД consolidated to ДВ 55/2011: https://www.mfa.bg/upload/548/Zakon_za_balgarskite_lichni_dokumenti-1.pdf
- Правилник за издаване на българските лични документи: https://kik-info.com/normativna-baza/pravilnici/0X2135663268/
- ЗЗД: https://lex.bg/laws/ldoc/2121934337
- Specimens: https://commons.wikimedia.org/wiki/File:Bulgarian_identity_card_back.png ,
  https://commons.wikimedia.org/wiki/File:Bulgarian_Identity_card_-_back_(2024).png ,
  https://en.wikipedia.org/wiki/File:BGRpassportbiodata.png
- PRADO: https://www.consilium.europa.eu/prado/en/BGR-BO-02001/index.html , BGR-BO-03001, BGR-AO-03001
- Regula Document Reader SDK 8.3 release notes: https://docs.regulaforensics.com/develop/doc-reader-sdk/release-notes/8-3/
