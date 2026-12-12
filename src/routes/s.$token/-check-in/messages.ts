// Every word of the check-in page, in English and Bulgarian (decision 86). Field problems come from the server as
// codes (`err_<code>` for errors, `warn_<code>` for soft warnings); an unknown code falls back to a general message.
import type { FieldErrorCode, FieldWarningCode } from '#/modules/check-in'
import { defineCatalogue } from '#/ui'
import type { Translate } from '#/ui'

export const checkInMessages = defineCatalogue({
  en: {
    pageTitle: 'Online check-in',
    kicker: 'Your stay',
    stayDates: '{arrival} to {departure}',
    bookedGuests: 'Guests in the booking: {party}',
    adultOne: '{count} adult',
    adultMany: '{count} adults',
    childOne: '{count} child',
    childMany: '{count} children',
    unavailableTitle: 'This page is not available',
    unavailableText:
      'The link may have expired or been replaced. Please ask your host for a new one.',
    reload: 'Reload the page',
    stepsLabel: 'Check-in steps',
    stepYou: 'Your details',
    stepGuests: 'Other guests',
    stepRules: 'House rules',
    stepPrivacy: 'Privacy',
    stepReview: 'Review',
    // Before you start, and the short privacy notice (the full one opens from it)
    startTitle: 'Before you start',
    needDocument: 'Your ID card or passport',
    needTime: 'About two minutes per guest',
    needSaved: 'Saved as you go, so you can come back',
    start: 'Start',
    exit: 'Exit',
    privacyWhoLabel: 'Who',
    privacyWhyLabel: 'Why',
    privacyWhereLabel: 'Where',
    privacyShortWhy:
      'The law requires every accommodation to keep a register of its guests. We ask for nothing else: no email, no phone, no photo of your document.',
    privacyShortWhere:
      'The details go to the Ministry of Tourism through its ЕСТИ register.',
    privacyRead: 'Read the full notice',
    privacyDialogTitle: 'Privacy notice',
    privacyClose: 'Back to check-in',
    privacyWhoTitle: 'Who holds and receives your data',
    privacyRightsTitle: 'Your rights',
    privacyKept: 'Kept: {period}',
    // The card's parts
    partAbout: 'About you',
    partAboutOther: 'About the guest',
    partDocument: 'Identity document',
    partReview: 'Check the details',
    editPart: 'Edit',
    editPartOf: 'Edit: {part}',
    name: 'Name',
    notFilled: 'Not filled in',
    back: 'Back',
    continue: 'Continue',
    saving: 'Saving…',
    draftSaved: 'Draft saved on the server.',
    draftFailed:
      'Could not save the draft. Check your connection. What you typed is still on this page.',
    generalError: 'Something went wrong. Please try again.',
    busyTryAgain:
      'Busy right now. Nothing you typed is lost; please try again in a moment.',
    errLeadExists:
      'Your own details were already started, maybe on another phone. Reload the page to continue.',
    errTooMany: 'This booking cannot take more guests.',
    errGuestGone: 'That guest could not be found. Reload the page.',
    errGuestConfirmed:
      'That guest is already saved. To correct saved details, please message your host.',
    // Your details
    leadTitle: 'Your details',
    leadLede:
      'Enter your own details first, as they appear in your identity document. Everything you type is saved on the server as you go, so you can leave and come back.',
    leadSaved: 'Your details are saved.',
    leadSavedReload: 'Saved. Reload to continue.',
    leadSavedFor: 'Saved for {name}.',
    savedNoCorrections: 'To correct saved details, please message your host.',
    // The card
    citizenship: 'Citizenship',
    citizenshipHint:
      'Choose this first: it decides which details are asked for.',
    chooseCountry: 'Choose a country',
    firstName: 'First name',
    middleName: "Father's name",
    lastName: 'Last name',
    birthDate: 'Date of birth',
    sex: 'Sex as in the document',
    male: 'Male',
    female: 'Female',
    egn: 'ЕГН (personal number)',
    egnHint: '10 digits.',
    documentType: 'Document type',
    chooseType: 'Choose a type',
    docIca: 'ID card',
    docPas: 'Passport',
    docDrl: 'Driving licence',
    documentNumber: 'Document number',
    documentNumberHint: 'Letters and digits only, as printed on the document.',
    documentCountry: 'Issuing country',
    documentIssuedOn: 'Date of issue',
    issueDateNotPrinted: 'My document has no date of issue printed on it',
    issueDateNotPrintedShort: 'Not printed on the document',
    arrivalOn: 'Arrives on',
    departureOn: 'Leaves on',
    ownDatesHint: 'Leave both empty if this guest stays for the whole booking.',
    hintCyrillic: 'Write in Cyrillic, as in your document.',
    hintLatin: 'Write in Latin letters, as printed in the document.',
    hintMiddleBg:
      "Your father's name as in your document. It may be left empty.",
    hintOptional: 'Optional.',
    hintMinorDocument:
      'Not needed for a guest under 18. If you fill in one document field, fill in the type, number and country.',
    saveGuest: 'Save guest',
    cancel: 'Cancel',
    checkFields: 'Please check these fields:',
    scanButton: 'Scan your document',
    scanSuggested:
      'These details came from your document. Check each one before you save.',
    checkHint: 'Please check: {message}',
    // Other guests
    guestsTitle: 'Other guests',
    guestsLede:
      'Add everyone who stays with you, children included. You can do it now or later through this same link.',
    guestsEntered: 'Saved: {confirmed} of {booked} guests',
    guestsMissing: 'Guests missing: {count}',
    guestsExtra:
      'More guests are saved than booked. That is allowed; your host will see it.',
    guestsLater:
      'You can come back to this link later and add the rest. Each guest can have their own arrival date.',
    addGuest: 'Add a guest',
    shareTitle: 'Share with your group',
    shareText:
      'The others can add themselves on their own phones through this same link.',
    shareWarning:
      'Share only with people staying with you. The link opens your stay.',
    shareButton: 'Share the link',
    shareCopied: 'Link copied. Send it to the people staying with you.',
    shareFailed:
      'Could not share. Copy the address from your browser’s address bar.',
    guestNumber: 'Guest {number}',
    guestComplete: 'Saved',
    guestDraft: 'Not finished',
    guestLead: 'You',
    continueGuest: 'Continue this guest',
    newGuestTitle: 'New guest',
    // House rules
    rulesTitle: 'House rules',
    rulesVersion: 'Version {version}',
    rulesFull: 'Read the full rules',
    rulesAccept: 'I have read the house rules and I accept them',
    rulesAccepted: 'You accepted version {version} of the house rules.',
    rulesChanged:
      'The house rules were updated while you were reading. Please read them again.',
    rulesNone: 'There are no house rules to accept.',
    rulesMissing: 'Accept the house rules to continue.',
    // Privacy
    privacyTitle: 'How we use your data',
    privacyController:
      'The controller is „Ел енд Ди“ ООД (ЕИК 123034984), which runs the apartments.',
    privacyWhy:
      'We ask for your identity details because the law requires every accommodation to keep a register of its guests (Tourism Act, Art. 116; GDPR Art. 6(1)(c)). We ask for nothing else: no email, no phone, no photo of your document.',
    privacyWho:
      'The details go to the Ministry of Tourism through its ЕСТИ register. Our processors are Railway (a US company; the data is held in its EU region, under standard contractual clauses), Resend, Telegram, SwitchBot and Beds24. Resend and Telegram only carry alerts without personal data. SwitchBot holds your door PIN under a label with your stay, and Beds24 holds your booking, this link and the message with the door code.',
    privacyFull:
      'The full notice: what we keep, why, on what basis, for how long, and your rights',
    privacyTableCaption: 'What we keep, why, on what basis and for how long',
    privacyColData: 'Data',
    privacyColPurpose: 'Purpose',
    privacyColBasis: 'Legal basis',
    privacyColKept: 'Kept',
    privacyIdData: 'Your identity details',
    privacyIdPurpose: 'The guest register required by law',
    privacyIdBasis: 'Legal duty (GDPR Art. 6(1)(c))',
    privacyRulesData: 'Acceptance of the house rules',
    privacyRulesPurpose: 'Proof of what you accepted',
    privacyRulesBasis: 'Legitimate interest (GDPR Art. 6(1)(f))',
    privacyAuditData: 'Audit log of who opened your data',
    privacyAuditPurpose: 'Protecting your data and accountability',
    privacyAuditBasis: 'Legitimate interest (GDPR Art. 6(1)(f))',
    privacyAuditKept: '2 years',
    privacyReportsData: 'Problem reports',
    privacyReportsPurpose: 'Fixing what you report',
    privacyReportsBasis: 'Legitimate interest (GDPR Art. 6(1)(f))',
    // The retention lines are built from the settings (privacy-periods.ts), not written here.
    privacyAfterCheckOut: '{period} after check-out',
    periodYear: '{count} year',
    periodYears: '{count} years',
    periodMonth: '{count} month',
    periodMonths: '{count} months',
    periodDay: '{count} day',
    periodDays: '{count} days',
    privacyRights:
      'You may ask for access to your data, for corrections, for erasure (as far as the legal duty allows), to restrict or object to its use, and you may complain to the Commission for Personal Data Protection (КЗЛД). To use these rights, message your host in the booking platform chat.',
    othersToldTitle: 'Tell the other guests',
    othersToldLede:
      'The other guests have the same rights. Please tell them how we use their data, as the privacy notice at the start of the form explains. You can open it again below.',
    privacyConfirm: 'I have told the other guests about this notice',
    privacyConfirmHint:
      'Tick this if you enter other guests. It is saved with your check-in.',
    // Review
    reviewTitle: 'Review and submit',
    reviewLede:
      'Check everything, then submit. After you submit, your details are never shown again; only names and a "complete" mark.',
    reviewDetails: 'Your details',
    reviewGuests: 'Guests',
    reviewRules: 'House rules',
    reviewPrivacy: 'Privacy notice',
    reviewDone: 'Done',
    reviewTodo: 'Still to do',
    reviewPrivacyTold: 'You confirmed that the other guests were told.',
    reviewPrivacyNot: 'Not confirmed yet. This does not stop you.',
    reviewNoRules: 'Nothing to accept',
    blockedLead: 'Save your own details first.',
    blockedRules: 'Accept the house rules first.',
    blockedOutdated: 'The house rules changed: accept the new version.',
    submit: 'Submit check-in',
    // Done
    doneTitle: 'Check-in complete',
    doneBody: 'Thank you. Your details are saved and are not shown again.',
    doneGuests: 'Guests saved',
    doneToAccess: 'Door code and how to get in',
    doneToStay: 'Back to your stay',
    // Problems with a field (server codes)
    err_required: 'This is needed.',
    err_not_allowed: 'This is not asked for your citizenship.',
    err_name_not_cyrillic: 'Write this in Cyrillic letters.',
    err_name_not_latin: 'Write this in Latin letters.',
    err_name_too_long: 'This name is too long.',
    err_egn_invalid: 'The ЕГН has 10 digits.',
    err_birth_date_in_future: 'The date of birth cannot be in the future.',
    err_issued_on_in_future: 'The date of issue cannot be in the future.',
    err_issued_before_birth:
      'The date of issue cannot be before the date of birth.',
    err_date_invalid: 'This is not a real date.',
    err_sex_invalid: 'Choose male or female.',
    err_country_invalid: 'Choose a country from the list.',
    err_document_type_invalid: 'Choose a document type.',
    err_document_number_invalid: 'Use letters and digits only.',
    err_document_number_too_long: 'The document number is too long.',
    err_arrival_before_stay: 'This is before the booking starts.',
    err_arrival_after_stay: 'This is after the booking ends.',
    err_departure_before_stay: 'This is before the booking starts.',
    err_departure_after_stay: 'This is after the booking ends.',
    err_departure_not_after_arrival:
      'The guest must stay at least one night: leave after arrival.',
    err_invalid: 'Please check this value.',
    // Soft warnings: the guest may still save
    warn_recommended_missing: 'You left this empty. Check your document.',
    warn_name_has_diacritics:
      'Accents may not be accepted by the register. Use the spelling in the machine-readable lines of the document.',
    warn_egn_checksum_mismatch: 'This ЕГН looks mistyped. Check it.',
    warn_egn_birth_date_unreadable: 'This ЕГН looks mistyped. Check it.',
    warn_egn_birth_date_mismatch:
      'The date of birth does not match the ЕГН. Check both.',
    warn_egn_sex_mismatch: 'The sex does not match the ЕГН. Check both.',
    warn_birth_date_implausible: 'This is a very old date of birth. Check it.',
  },
  bg: {
    pageTitle: 'Онлайн настаняване',
    kicker: 'Вашият престой',
    stayDates: '{arrival} до {departure}',
    bookedGuests: 'Гости в резервацията: {party}',
    adultOne: '{count} възрастен',
    adultMany: '{count} възрастни',
    childOne: '{count} дете',
    childMany: '{count} деца',
    unavailableTitle: 'Тази страница не е достъпна',
    unavailableText:
      'Връзката може да е изтекла или заменена. Моля, поискайте нова от домакина.',
    reload: 'Презареди страницата',
    stepsLabel: 'Стъпки на настаняването',
    stepYou: 'Вашите данни',
    stepGuests: 'Други гости',
    stepRules: 'Правила за дома',
    stepPrivacy: 'Поверителност',
    stepReview: 'Преглед',
    // Преди да започнете и краткото уведомление (пълното се отваря от него)
    startTitle: 'Преди да започнете',
    needDocument: 'Вашата лична карта или паспорт',
    needTime: 'Около две минути на гост',
    needSaved: 'Запазва се, докато пишете, и можете да се върнете',
    start: 'Започнете',
    exit: 'Изход',
    privacyWhoLabel: 'Кой',
    privacyWhyLabel: 'Защо',
    privacyWhereLabel: 'Къде',
    privacyShortWhy:
      'Законът изисква всяко място за настаняване да води регистър на гостите. Не искаме нищо друго: нито имейл, нито телефон, нито снимка на документа ви.',
    privacyShortWhere:
      'Данните отиват в Министерството на туризма през регистъра ЕСТИ.',
    privacyRead: 'Прочетете пълното уведомление',
    privacyDialogTitle: 'Уведомление за поверителност',
    privacyClose: 'Назад към регистрацията',
    privacyWhoTitle: 'Кой държи и получава данните ви',
    privacyRightsTitle: 'Вашите права',
    privacyKept: 'Срок: {period}',
    // Частите на картата
    partAbout: 'За вас',
    partAboutOther: 'За госта',
    partDocument: 'Документ за самоличност',
    partReview: 'Проверете данните',
    editPart: 'Промени',
    editPartOf: 'Промени: {part}',
    name: 'Име',
    notFilled: 'Не е попълнено',
    back: 'Назад',
    continue: 'Напред',
    saving: 'Запазване…',
    draftSaved: 'Черновата е запазена на сървъра.',
    draftFailed:
      'Черновата не можа да се запази. Проверете връзката. Написаното остава на страницата.',
    generalError: 'Нещо се обърка. Опитайте отново.',
    busyTryAgain:
      'В момента сме заети. Нищо от въведеното не се губи; опитайте отново след малко.',
    errLeadExists:
      'Вашите данни вече са започнати, може би на друг телефон. Презаредете страницата, за да продължите.',
    errTooMany: 'Резервацията не може да поеме повече гости.',
    errGuestGone: 'Този гост не е намерен. Презаредете страницата.',
    errGuestConfirmed:
      'Този гост вече е запазен. За поправка на запазени данни пишете на домакина.',
    leadTitle: 'Вашите данни',
    leadLede:
      'Първо попълнете собствените си данни, както са в личния ви документ. Всичко написано се запазва на сървъра в движение, така че можете да излезете и да се върнете.',
    leadSaved: 'Вашите данни са запазени.',
    leadSavedReload: 'Запазено. Презаредете страницата, за да продължите.',
    leadSavedFor: 'Запазено за {name}.',
    savedNoCorrections: 'За поправка на запазени данни пишете на домакина.',
    citizenship: 'Гражданство',
    citizenshipHint: 'Изберете първо това: от него зависи кои данни се искат.',
    chooseCountry: 'Изберете държава',
    firstName: 'Собствено име',
    middleName: 'Бащино име',
    lastName: 'Фамилия',
    birthDate: 'Дата на раждане',
    sex: 'Пол според документа',
    male: 'Мъж',
    female: 'Жена',
    egn: 'ЕГН',
    egnHint: '10 цифри.',
    documentType: 'Вид документ',
    chooseType: 'Изберете вид',
    docIca: 'Лична карта',
    docPas: 'Паспорт',
    docDrl: 'Шофьорска книжка',
    documentNumber: 'Номер на документа',
    documentNumberHint: 'Само букви и цифри, както са отпечатани в документа.',
    documentCountry: 'Издаващата държава',
    documentIssuedOn: 'Дата на издаване',
    issueDateNotPrinted: 'В документа ми няма отпечатана дата на издаване',
    issueDateNotPrintedShort: 'Не е отпечатана в документа',
    arrivalOn: 'Пристига на',
    departureOn: 'Заминава на',
    ownDatesHint: 'Оставете двете празни, ако гостът е за цялата резервация.',
    hintCyrillic: 'Пишете на кирилица, както е в документа.',
    hintLatin: 'Пишете на латиница, както е отпечатано в документа.',
    hintMiddleBg: 'Бащиното име както е в документа. Може да остане празно.',
    hintOptional: 'По желание.',
    hintMinorDocument:
      'Не е нужен за гост под 18 години. Ако попълните едно поле за документа, попълнете вида, номера и държавата.',
    saveGuest: 'Запази госта',
    cancel: 'Отказ',
    checkFields: 'Моля, проверете тези полета:',
    scanButton: 'Сканирайте документа',
    scanSuggested:
      'Тези данни са от документа ви. Проверете всяко поле, преди да запазите.',
    checkHint: 'Моля, проверете: {message}',
    guestsTitle: 'Други гости',
    guestsLede:
      'Добавете всички, които отсядат с вас, включително децата. Можете сега или по-късно през същата връзка.',
    guestsEntered: 'Запазени: {confirmed} от {booked} гости',
    guestsMissing: 'Липсващи гости: {count}',
    guestsExtra:
      'Запазени са повече гости от резервираните. Това е позволено; домакинът ще го види.',
    guestsLater:
      'Можете да се върнете към тази връзка по-късно и да добавите останалите. Всеки гост може да има своя дата на пристигане.',
    addGuest: 'Добави гост',
    shareTitle: 'Споделете с групата си',
    shareText:
      'Останалите могат да се добавят сами от своите телефони през същата връзка.',
    shareWarning:
      'Споделяйте само с хората, които са отседнали с вас. Връзката отваря вашия престой.',
    shareButton: 'Споделете връзката',
    shareCopied:
      'Връзката е копирана. Изпратете я на хората, които са отседнали с вас.',
    shareFailed:
      'Не успяхме да споделим. Копирайте адреса от адресната лента на браузъра.',
    guestNumber: 'Гост {number}',
    guestComplete: 'Запазен',
    guestDraft: 'Неприключен',
    guestLead: 'Вие',
    continueGuest: 'Продължи с този гост',
    newGuestTitle: 'Нов гост',
    rulesTitle: 'Правила за дома',
    rulesVersion: 'Версия {version}',
    rulesFull: 'Прочетете всички правила',
    rulesAccept: 'Прочетох правилата за дома и ги приемам',
    rulesAccepted: 'Приехте версия {version} на правилата за дома.',
    rulesChanged:
      'Правилата за дома бяха обновени, докато четяхте. Моля, прочетете ги отново.',
    rulesNone: 'Няма правила за дома, които да приемете.',
    rulesMissing: 'Приемете правилата за дома, за да продължите.',
    privacyTitle: 'Как използваме данните ви',
    privacyController:
      'Администратор е „Ел енд Ди“ ООД (ЕИК 123034984), което стопанисва апартаментите.',
    privacyWhy:
      'Искаме данните от личния ви документ, защото законът изисква всяко място за настаняване да води регистър на гостите (Закон за туризма, чл. 116; GDPR, чл. 6, пар. 1, б. „в“). Не искаме нищо друго: нито имейл, нито телефон, нито снимка на документа.',
    privacyWho:
      'Данните отиват в Министерството на туризма през регистъра ЕСТИ. Обработващи данни са Railway (американска компания; данните са в нейния регион в ЕС, със стандартни договорни клаузи), Resend, Telegram, SwitchBot и Beds24. Resend и Telegram носят само известия без лични данни. SwitchBot пази ПИН кода на вратата с етикет за престоя ви, а Beds24 пази резервацията ви, тази връзка и съобщението с кода за вратата.',
    privacyFull:
      'Пълното уведомление: какво пазим, защо, на какво основание, докога и вашите права',
    privacyTableCaption: 'Какво пазим, защо, на какво основание и докога',
    privacyColData: 'Данни',
    privacyColPurpose: 'Цел',
    privacyColBasis: 'Правно основание',
    privacyColKept: 'Срок',
    privacyIdData: 'Данните от личния ви документ',
    privacyIdPurpose: 'Регистърът на гостите по закон',
    privacyIdBasis: 'Законово задължение (GDPR, чл. 6, пар. 1, б. „в“)',
    privacyRulesData: 'Приемането на правилата за дома',
    privacyRulesPurpose: 'Доказателство какво сте приели',
    privacyRulesBasis: 'Законен интерес (GDPR, чл. 6, пар. 1, б. „е“)',
    privacyAuditData: 'Журнал кой е отварял данните ви',
    privacyAuditPurpose: 'Защита на данните и отчетност',
    privacyAuditBasis: 'Законен интерес (GDPR, чл. 6, пар. 1, б. „е“)',
    privacyAuditKept: '2 години',
    privacyReportsData: 'Съобщения за проблем',
    privacyReportsPurpose: 'Отстраняване на подаденото',
    privacyReportsBasis: 'Законен интерес (GDPR, чл. 6, пар. 1, б. „е“)',
    privacyAfterCheckOut: '{period} след напускането',
    periodYear: '{count} година',
    periodYears: '{count} години',
    periodMonth: '{count} месец',
    periodMonths: '{count} месеца',
    periodDay: '{count} ден',
    periodDays: '{count} дни',
    privacyRights:
      'Можете да поискате достъп до данните си, поправка, изтриване (доколкото законовото задължение позволява), ограничаване или възражение срещу обработването, както и да подадете жалба до Комисията за защита на личните данни (КЗЛД). За тези права пишете на домакина в чата на платформата за резервации.',
    othersToldTitle: 'Информирайте другите гости',
    othersToldLede:
      'Другите гости имат същите права. Моля, кажете им как използваме данните им, както обяснява уведомлението за поверителност в началото на формата. Можете да го отворите отново по-долу.',
    privacyConfirm: 'Информирах другите гости за това уведомление',
    privacyConfirmHint:
      'Отбележете, ако въвеждате други гости. Това се запазва с настаняването ви.',
    reviewTitle: 'Преглед и изпращане',
    reviewLede:
      'Проверете всичко и изпратете. След изпращане данните ви никога не се показват отново; остават само имената и знак „завършено“.',
    reviewDetails: 'Вашите данни',
    reviewGuests: 'Гости',
    reviewRules: 'Правила за дома',
    reviewPrivacy: 'Уведомление за поверителност',
    reviewDone: 'Готово',
    reviewTodo: 'Остава',
    reviewPrivacyTold: 'Потвърдихте, че другите гости са информирани.',
    reviewPrivacyNot: 'Още не е потвърдено. Това не ви спира.',
    reviewNoRules: 'Няма какво да се приема',
    blockedLead: 'Първо запазете собствените си данни.',
    blockedRules: 'Първо приемете правилата за дома.',
    blockedOutdated: 'Правилата за дома се промениха: приемете новата версия.',
    submit: 'Изпрати настаняването',
    doneTitle: 'Настаняването е завършено',
    doneBody: 'Благодарим. Данните ви са запазени и не се показват отново.',
    doneGuests: 'Запазени гости',
    doneToAccess: 'Кодът за вратата и как да влезете',
    doneToStay: 'Обратно към престоя',
    err_required: 'Това е необходимо.',
    err_not_allowed: 'Това не се иска за вашето гражданство.',
    err_name_not_cyrillic: 'Пишете това с кирилица.',
    err_name_not_latin: 'Пишете това с латиница.',
    err_name_too_long: 'Името е твърде дълго.',
    err_egn_invalid: 'ЕГН се състои от 10 цифри.',
    err_birth_date_in_future: 'Датата на раждане не може да е в бъдещето.',
    err_issued_on_in_future: 'Датата на издаване не може да е в бъдещето.',
    err_issued_before_birth:
      'Датата на издаване не може да е преди датата на раждане.',
    err_date_invalid: 'Това не е реална дата.',
    err_sex_invalid: 'Изберете мъж или жена.',
    err_country_invalid: 'Изберете държава от списъка.',
    err_document_type_invalid: 'Изберете вид документ.',
    err_document_number_invalid: 'Само букви и цифри.',
    err_document_number_too_long: 'Номерът на документа е твърде дълъг.',
    err_arrival_before_stay: 'Това е преди началото на резервацията.',
    err_arrival_after_stay: 'Това е след края на резервацията.',
    err_departure_before_stay: 'Това е преди началото на резервацията.',
    err_departure_after_stay: 'Това е след края на резервацията.',
    err_departure_not_after_arrival:
      'Гостът трябва да остане поне една нощувка: заминаването е след пристигането.',
    err_invalid: 'Моля, проверете тази стойност.',
    warn_recommended_missing: 'Оставили сте това празно. Проверете документа.',
    warn_name_has_diacritics:
      'Регистърът може да не приеме ударения. Ползвайте изписването от машинночетимите редове на документа.',
    warn_egn_checksum_mismatch: 'Това ЕГН изглежда сгрешено. Проверете го.',
    warn_egn_birth_date_unreadable: 'Това ЕГН изглежда сгрешено. Проверете го.',
    warn_egn_birth_date_mismatch:
      'Датата на раждане не съвпада с ЕГН. Проверете и двете.',
    warn_egn_sex_mismatch: 'Полът не съвпада с ЕГН. Проверете и двете.',
    warn_birth_date_implausible: 'Много стара дата на раждане. Проверете я.',
  },
})

export type CheckInT = Translate<(typeof checkInMessages)['en']>

/** The booking's party, e.g. "2 adults, 1 child" (spec 3.2); a count of 0 is left out unless both are 0. */
export function bookedParty(
  t: CheckInT,
  adults: number,
  children: number,
): string {
  const adultText = t(adults === 1 ? 'adultOne' : 'adultMany', {
    count: adults,
  })
  const childText = t(children === 1 ? 'childOne' : 'childMany', {
    count: children,
  })
  if (children === 0) return adultText
  return adults === 0 ? childText : `${adultText}, ${childText}`
}
type IssueKey = Extract<
  keyof (typeof checkInMessages)['en'],
  `err_${string}` | `warn_${string}`
>

// The words of every code the rules can return, keyed by the module's own code lists: a new code fails to compile
// here until it has its words in both languages. 'invalid' and 'entry_method_invalid' are not the guest's to fix on
// a field, so they show the general message.
const ERROR_WORDS = {
  invalid: 'err_invalid',
  required: 'err_required',
  not_allowed: 'err_not_allowed',
  date_invalid: 'err_date_invalid',
  name_too_long: 'err_name_too_long',
  name_not_cyrillic: 'err_name_not_cyrillic',
  name_not_latin: 'err_name_not_latin',
  sex_invalid: 'err_sex_invalid',
  country_invalid: 'err_country_invalid',
  egn_invalid: 'err_egn_invalid',
  document_type_invalid: 'err_document_type_invalid',
  document_number_invalid: 'err_document_number_invalid',
  document_number_too_long: 'err_document_number_too_long',
  birth_date_in_future: 'err_birth_date_in_future',
  issued_on_in_future: 'err_issued_on_in_future',
  issued_before_birth: 'err_issued_before_birth',
  arrival_before_stay: 'err_arrival_before_stay',
  arrival_after_stay: 'err_arrival_after_stay',
  departure_before_stay: 'err_departure_before_stay',
  departure_after_stay: 'err_departure_after_stay',
  departure_not_after_arrival: 'err_departure_not_after_arrival',
  entry_method_invalid: 'err_invalid',
} as const satisfies Record<FieldErrorCode, IssueKey>
const WARNING_WORDS = {
  recommended_missing: 'warn_recommended_missing',
  name_has_diacritics: 'warn_name_has_diacritics',
  egn_checksum_mismatch: 'warn_egn_checksum_mismatch',
  egn_birth_date_unreadable: 'warn_egn_birth_date_unreadable',
  egn_birth_date_mismatch: 'warn_egn_birth_date_mismatch',
  egn_sex_mismatch: 'warn_egn_sex_mismatch',
  birth_date_implausible: 'warn_birth_date_implausible',
} as const satisfies Record<FieldWarningCode, IssueKey>

/**
 * The text for a server problem code. The server's code arrives as a plain string, so one this page does not know
 * (a newer server) gets the general message instead of a bare code.
 */
export function issueMessage(
  t: CheckInT,
  kind: 'error' | 'warning',
  code: string,
): string {
  const words: Readonly<Record<string, IssueKey>> =
    kind === 'error' ? ERROR_WORDS : WARNING_WORDS
  return t(Object.hasOwn(words, code) ? words[code] : 'err_invalid')
}
