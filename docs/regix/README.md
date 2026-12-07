# RegiX access for ЕСТИ: application pack

Status, 2026-12-03: **МИДТ answered our questions (below). Both documents are complete and ready to sign and send to
regix@egov.government.bg.**

The applicant (RegiX consumer) is „Ел енд Ди“ ООД, the operator (ЛИДО) of both apartments. „Фортунатус“ ЕООД is named as
the system's developer and files as Ел енд Ди's authorised person. The Ministry of Tourism's notice allows that when a
power of attorney is attached.

## Where things stand

**Done**
- МИДТ answered the five questions (see [МИДТ's answers](#мидтs-answers-2026-12-03)).
- Application (Приложение № 4) filled in on the official 2024 template: both companies, both apartments, the contact
  person and the system. No placeholders left.
- Power of attorney from Ел енд Ди ООД to Фортунатус ЕООД filled in: valid until revoked in writing (owner's choice,
  2026-12-03); its date is the date of the КЕП signature. No placeholders left.
- Company details checked in the Търговски регистър (via papagal.bg). Place names, УИН, type and addresses checked in
  the ЕСТИ profile (Места за настаняване).

**Waiting on the owner**
1. ~~Choose when the power of attorney expires.~~ Until revoked (2026-12-03).
2. Check Ел енд Ди's method of representation in the Търговски регистър (field „Начин на представляване“).
   - „поотделно“ or „заедно и поотделно“: one manager can sign the power of attorney alone; delete the other signature
     line.
   - „заедно“: both managers sign.
   - The draft has both signature lines, which is valid either way.
3. Decide whether to add the other places in the same ЕСТИ profile (see below). The annex has room for 7.
4. Confirm the system name, drafted as „apt-manager – система за онлайн регистрация на гости“.

**Next steps**
1. ~~Send the question e-mail to МИДТ.~~ Answered 2026-12-03.
2. ~~Check that the template is current.~~ МИДТ confirmed `2024_Приложение_№4.v1` is current and attached a copy.
   Optional: save their attachment into `source/` so it can be compared with the copy the drafts are built on.
3. Save both documents as PDF from Word and sign each PDF with КЕП (B-Trust, Evrotrust, InfoNotary…):
   - power of attorney: Ел енд Ди's manager(s), see point 2 above;
   - application: Божидар Тодоров Денев for Фортунатус ЕООД.
4. Send both signed PDFs to regix@egov.government.bg with the submission e-mail below (МИДТ: „Можете да го изпратите
   по всички начини“; ССЕВ also works). Keep any incoming number (входящ номер) they give: follow-ups go by it.
5. Optional: tell the Ministry of Tourism (esti.mn@tourism.government.bg) the application is filed, and ask them to add
   both places to the ЕСТИ test environment (estitest).
6. After the OIDs arrive (one per apartment, see МИДТ's answer 3):
   - for each OID, generate a key and a certificate request (CSR) with that OID in the subject
     (`/C=BG/ST=OID:<OID>/CN=<domain>`), so two keys and two test certificates;
   - the app picks the certificate of the apartment it is registering a guest for;
   - build and test against `https://service-regix-test.egov.bg/RegiXEntryPointV2.svc/basic`.

   Production follows after the minister's order, with a new certificate. Expect weeks to months in total; keep using
   the ЕСТИ CSV upload meanwhile.

**Before going live (not needed for the application):** a data processing agreement (GDPR art. 28) between Ел енд Ди
ООД and Фортунатус ЕООД, since Фортунатус will process guest data on Ел енд Ди's behalf.

## Files

| File | What it is |
|---|---|
| `Prilozhenie-4_El-end-Di_DRAFT.docx` | The official RegiX application (Приложение № 4, 2024 template), filled in: cover letter, application, and an annex row per apartment |
| `Palnomoshtno_RegiX_DRAFT.docx` | Power of attorney from „Ел енд Ди“ ООД to „Фортунатус“ ЕООД |
| `source/2024_Prilozhenie_4.v1_official-template.docx` | The template exactly as downloaded (Internet Archive capture of 2025-06-01; the ministry site rejects automated downloads) |
| `source/2024_Prilozhenie_4.v1_runs-merged.docx` | The same template with Word's fragmented text runs merged, which the fill script works on |
| `source/fill_prilozhenie4.py`, `source/make_poa.js` | The scripts that fill in the two documents. All values are at the top of each script |
| `source/build.sh` | Rebuilds both drafts. Needs Python with `lxml` and Node with the `docx` package |

No yellow **[bracket]** placeholders are left in either document. To change a value, edit it in the script and run
`source/build.sh`, rather than editing the Word files by hand. That keeps the two documents consistent with each other.

## Filled-in details

| | Value | Source |
|---|---|---|
| Applicant (ЛИДО) | „Ел енд Ди“ ООД, ЕИК 123034984, гр. Стара Загора 6000, ул. „Кирил и Методий“ № 49, ет. 1, ап. 1; managers Даниела Карлова Аврамова and Лидия Карлова Маркова | Търговски регистър via papagal.bg, 2026-11-24 |
| Developer and filer | „Фортунатус“ ЕООД, ЕИК 206094745, гр. Стара Загора 6000, ул. „Кирил и Методий“ № 60, ет. 6, ап. 20; manager Божидар Тодоров Денев | Търговски регистър via papagal.bg, 2026-11-24 |
| Contact person (чл. 10, ал. 8 of the RegiX general terms; also the contact for both places) | Божидар Тодоров Денев, управител на „Фортунатус“ ЕООД, +359 897 37 7007, denev@kodes.agency | Owner, 2026-11-24 |
| Place A10 | Апартаменти за гости „Елеганс Експо 10“, УИН `СФ-3РФ-1Ц9-А0`, гр. София, ул. „Обиколна“, бл. 647, вх. А, ет. 3, ап. 10 | ЕСТИ profile, 2026-11-24 |
| Place A11 | Апартаменти за гости „Елеганс Експо 11“, УИН `СФ-3РШ-1Ц9-А0`, гр. София, ул. „Обиколна“, бл. 647, вх. А, ет. 3, ап. 11 | ЕСТИ profile, 2026-11-24 |

**The third character of each УИН is the DIGIT 3 (U+0033), not the Cyrillic letter З.** Vrbo shows the letter, which
looks the same but would not match in ЕСТИ. The scripts write the УИН with character escapes, so a hand edit cannot
bring the letter back by accident.

## Other places in the same ЕСТИ profile

The ЕСТИ login used for the apartments also lists three other places, which are not in the application:
- Хотел „ЕЛЕГАНС“, Стара Загора (`СТ-З3Р-092-В1`);
- Апартаменти за гости „Elegance“, Стара Загора (`СТ-008-1Ц9-А0`);
- Апартаменти за гости, Смолян, с. Стойките (`СЛ-0ВГ-1Ц9-А0`).

If the system may register guests for any of them later, adding them to the annex now avoids a second application.
Check first which company operates each of them: the annex names the operator per place.

## МИДТ's answers (2026-12-03)

Received by e-mail in reply to our questions:

| Question | Answer | What it changes |
|---|---|---|
| 1. Is the 2024 Приложение № 4 current, and how to submit? | „Образеца е актуален“ (a copy was attached). Any channel; by e-mail to regix@egov.government.bg | Nothing in the drafts. Send to regix@egov.government.bg |
| 2. Is the application enough, or is an info-regix.egov.bg profile also needed? | „Достатъчно е само заявлнието.“ | No consumer profile needed |
| 3. Can one OID and one client certificate cover both places? | „Не, за всеки един хотел или място за настаняване, трябва да има уникален обектен идентификатор.“ | Two OIDs, so two client certificates. The annex already has a separate row and OID column per place; the submission e-mail asks for one OID per place |
| 4. Is a fixed IP address required for HTTPS access? | „Не, не се изисква.“ | No static-IP relay needed: the RegiX client can run on Cloudflare Workers directly |
| 5. Can Фортунатус ЕООД sign as Ел енд Ди's attorney? | Quoted the RegiX general terms, чл. 18, ал. 1: access is requested by „лицата по чл. 2, ал. 1, т. 1 и 2 или техни представители по закон или по пълномощие“ | Yes: filing by power of attorney is allowed |

## Submission e-mail (copy and paste)

To: regix@egov.government.bg
Attachments: the signed application (PDF) and the signed power of attorney (PDF)

**Относно: Заявление за достъп до RegiX – вписване на данни в ЕСТИ – „Ел енд Ди“ ООД, ЕИК 123034984**

> Уважаеми колеги,
>
> Благодарим за отговора. Приложено изпращаме заявление по Приложение № 4 за достъп до RegiX с цел вписване на данни в
> Единната система за туристическа информация по чл. 116 от Закона за туризма за местата за настаняване на
> „Ел енд Ди“ ООД (ЕИК 123034984):
>
> - Апартаменти за гости „Елеганс Експо 10“, УИН СФ-3РФ-1Ц9-А0;
> - Апартаменти за гости „Елеганс Експо 11“, УИН СФ-3РШ-1Ц9-А0.
>
> Съгласно Вашите указания моля за отделен обектен идентификатор (OID) за всяко от двете места за настаняване.
>
> Заявлението се подава от „Фортунатус“ ЕООД (ЕИК 206094745) като пълномощник на „Ел енд Ди“ ООД, на основание чл. 18,
> ал. 1 от Общите условия за ползване на RegiX.
>
> Приложения:
> 1. Заявление по Приложение № 4, подписано с КЕП;
> 2. Пълномощно от „Ел енд Ди“ ООД в полза на „Фортунатус“ ЕООД, подписано с КЕП.
>
> С уважение,
> Божидар Денев
> управител, „Фортунатус“ ЕООД
> +359 897 37 7007
> denev@kodes.agency

## МИДТ contacts (checked 2026-11-27)

МЕУ (Министерство на електронното управление) is now part of МИДТ. Its old site e-gov.bg redirects to midt.gov.bg.

| | |
|---|---|
| Деловодство (official registry, e-mail) | docs@midt.government.bg |
| Деловодство (phone) | +359 2 807 5381, Mon–Fri 9:00–17:30 |
| Address | ул. „Княз Александър I“ 12, 1000 София |
| Contact form | https://midt.gov.bg/bg/contacts |
| RegiX page | https://midt.gov.bg/bg/digital-transformation/management/regix (general description only, no contact) |

МИДТ confirmed on 2026-12-03 that regix@egov.government.bg is the address for RegiX applications.

## Follow-up e-mail to МИДТ (sent; answered 2026-12-03)

To: docs@midt.government.bg
Cc: regix@egov.government.bg

**Относно: Запитване относно заявление за достъп до RegiX за вписване на данни в ЕСТИ („Ел енд Ди“ ООД)**

> Уважаеми колеги,
>
> Миналата седмица изпратихме запитване на regix@egov.government.bg, но не сме получили отговор и не сме сигурни, че
> адресът е актуален след вливането на МЕУ в МИДТ. Затова го изпращаме и до деловодството на министерството.
>
> „Ел енд Ди“ ООД (ЕИК 123034984) стопанисва две места за настаняване в гр. София, вписани в ЕСТИ (УИН СФ-3РФ-1Ц9-А0 и
> СФ-3РШ-1Ц9-А0). Искаме да подаваме данните за туристическите регистрации в ЕСТИ по чл. 116 от Закона за туризма
> автоматично чрез RegiX, със собствена информационна система, разработена от „Фортунатус“ ЕООД (ЕИК 206094745).
>
> Моля, насочете запитването към звеното, което отговаря за RegiX, и ни уведомете:
>
> 1. Актуален ли е образецът на заявление „2024_Приложение_№4.v1“ от unifiedmodel.egov.bg и по кой канал да го подадем
>    (ССЕВ или електронна поща, и на кой адрес)?
> 2. Достатъчно ли е заявлението, или е необходим и профил на потребител в info-regix.egov.bg?
> 3. Може ли един OID и един клиентски сертификат да обхванат и двете места за настаняване?
> 4. Изисква ли се фиксиран IP адрес за достъп през интернет (HTTPS)?
> 5. Може ли заявлението да бъде подписано от „Фортунатус“ ЕООД като пълномощник на „Ел енд Ди“ ООД, с приложено
>    пълномощно, подписано с КЕП?
>
> Ако е по-удобно, ще се радваме на обаждане на посочения телефон.
>
> С уважение,
> Божидар Денев
> управител, „Фортунатус“ ЕООД
> +359 897 37 7007
> denev@kodes.agency

## First question e-mail to МИДТ (sent, no reply)

To: regix@egov.government.bg

**Относно: Въпроси преди подаване на заявление за достъп до RegiX (вписване на данни в ЕСТИ)**

> Уважаеми колеги,
>
> „Ел енд Ди“ ООД (ЕИК 123034984) стопанисва две места за настаняване клас „В“ в гр. София, вписани в ЕСТИ. Подготвяме
> заявление по Приложение № 4 за достъп до RegiX, за да подаваме данните за туристическите регистрации автоматично в
> ЕСТИ по чл. 116 от Закона за туризма чрез собствена информационна система, разработена от „Фортунатус“ ЕООД. Преди да
> подадем заявлението, бихме искали да уточним:
>
> 1. Актуален ли е образецът „2024_Приложение_№4.v1“, публикуван на unifiedmodel.egov.bg, след вливането на МЕУ в МИДТ,
>    и по кой канал да го подадем: чрез ССЕВ до МИДТ или по електронна поща на regix@egov.government.bg?
> 2. Достатъчно ли е заявлението по Приложение № 4, или е необходима и регистрация на профил на потребител в
>    info-regix.egov.bg?
> 3. Може ли едно заявление, един OID и един клиентски сертификат да обхванат и двете места за настаняване на
>    дружеството?
> 4. Прилага ли се ограничение на достъпа по IP адрес за потребители със собствена информационна система, свързани през
>    интернет (HTTPS)? Системата работи в облачна инфраструктура без фиксиран изходящ IP адрес.
> 5. Заявлението ще бъде подписано от „Фортунатус“ ЕООД като пълномощник на „Ел енд Ди“ ООД, с приложено пълномощно,
>    подписано с КЕП. Достатъчно ли е това? Възможно ли е в бъдеще един OID на системата на разработчика да обслужва
>    места за настаняване на различни лица, извършващи дейност (всяко със свое заявление или пълномощно)?
> 6. Какъв е обичайният срок за разглеждане, дължи ли се такса и какъв е срокът на валидност на сертификатите?
>
> Благодарим предварително.
>
> С уважение,
> Божидар Денев
> управител, „Фортунатус“ ЕООД
> +359 897 37 7007
> denev@kodes.agency

## What the drafts assume

- **Addressee changed to МИДТ.** The 2024 template is addressed to the Minister of e-Government (МЕУ), which has since
  merged into МИДТ.
- **Ticked boxes:**
  - „вписване на данни в регистри и бази данни“;
  - the declaration accepting the RegiX general terms (the notice requires it explicitly);
  - „чрез собствена информационна система“;
  - „През интернет (HTTPS)“.
- **OID:** „няма“ (none issued yet).
- **Static IP:** left empty. The template asks for one only for the Ministry-provided client application, and МИДТ
  confirmed it is not required for HTTPS access.
- **ЕГН (1.5):** „не е приложимо (юридическо лице)“, because the operator is a company.
- **Activity (2):** „Хотелиерство: нощувки в място за настаняване клас „В“ – апартаменти за гости“. ЕСТИ lists both
  places as „Апартаменти за гости“, category 0.
- **System description and technologies (4.2, 4.4):** describe the planned system (TypeScript web app on Cloudflare,
  SOAP over HTTPS with a client certificate, encrypted storage).

## Sources

- Ministry of Tourism notice (read 2026-11-24):
  https://www.tourism.government.bg/bg/content/na-vnimanieno-na-khotelierite-zayavlenie-za-predostavyane-na-vzmozhnost-za-predavane-na
  It requires:
  - all applicable fields filled (applicant, information system, contact persons);
  - explicit acceptance of the general terms;
  - a КЕП signature „от лицето, извършващо дейност в обекта (ЛИДО), или от надлежно упълномощено лице“;
  - when filed by an attorney, „документ, удостоверяващ представителната му власт“.
- Template: the unified-model page above.
- RegiX technical guides: https://info-regix.egov.bg/public/guides/Guides.md (certificate request with the OID, test and
  production endpoints, CallContext).
- Background research: `../research/esti-2026-update.md`.
