// The document scanner's words, English and Bulgarian (decision 86). Plain language: the guest holds a card to a
// phone, so every hint says what to do, not what went wrong.
import { defineCatalogue } from '#/ui'
import type { Translate } from '#/ui'

export const scannerMessages = defineCatalogue({
  en: {
    // The panel in the guest card
    scanTitle: 'Scan your document',
    scanIntro: 'Take a photo to fill in your details or type them below.',
    privacy: 'Your photo stays on this device and is never saved.',
    chooseId: 'ID card',
    chooseIdHint: 'Back of card · 3 rows with <<<',
    choosePassport: 'Passport',
    choosePassportHint: 'Photo page · 2 rows with <<<',
    loading: 'Loading the scanner…',
    loadFailed:
      'The scanner could not load. Check the connection and try again, or type your details below.',
    tryAgain: 'Try again',
    // Camera problems
    blockedTitle: 'Open this page in your browser to scan',
    blockedText:
      'This app’s browser does not let the page use the camera. Copy the link, open it in Safari or Chrome, and scan there. Or type your details below.',
    deniedText:
      'The camera is blocked for this page. Copy the link and open it in Safari or Chrome, or allow the camera in your browser’s settings. Or type your details below.',
    copyLink: 'Copy the link',
    linkCopied: 'Link copied. Paste it into your browser.',
    copyFailed:
      'Could not copy. Press and hold the address bar to copy the link.',
    missingText: 'No camera was found on this device. Type your details below.',
    busyText:
      'The camera is in use by another app. Close it and try again, or type your details below.',
    errorText:
      'The camera could not start. Try again, or type your details below.',
    stoppedText:
      'The camera stopped (another app may have taken it). Try again, or type your details below.',
    // The camera screen
    cameraTitle: 'Document camera',
    stepBack: 'Back of the ID card',
    stepPage: 'Passport photo page',
    closeCamera: 'Close the camera',
    torch: 'Light',
    shutter: 'Take photo',
    retry: 'Retake photo',
    cardLines: '3 rows with <<<',
    pageLines: '2 rows with <<<',
    hintStarting: 'Starting the camera…',
    hintPreparing: 'Preparing the reader…',
    hintPreparingPercent: 'Preparing the reader… {percent}%',
    hintFindId: 'Line up the 3 rows on the back of the card',
    hintFindPassport: 'Align the two rows below the passport photo',
    hintDark: 'Too dark. Find more light.',
    hintGlare: 'Tilt slightly to avoid glare',
    hintDetail: 'Taking photo…',
    hintFocus: 'Hold still until the rows look sharp',
    hintPageRetake: 'Fill the frame and focus on both rows',
    hintPageCloser: 'Move closer to fill the box with both rows',
    hintCloser: 'Move a little closer',
    hintFurther: 'Move a little further away',
    hintStraighten: 'Hold the document straight in the frame',
    hintSteady: 'Hold still until the text is sharp',
    hintRead: 'Hold still and take a photo',
    hintManual: 'Reading your photo…',
    hintManualFailed: 'Check that every row is inside the box',
    hintFailed: 'The reader stopped. Check the connection and try again.',
    hintDone: 'Document read',
    // After a scan
    filledTitle: 'Filled in from your document',
    filledText:
      'Check every field against your document before you tap Save guest.',
    scanAgain: 'Scan again',
    noticeCyrillic:
      'Your names were turned into Cyrillic from the Latin letters in the code lines. Check every letter: А or Ъ, Й or Ь, Ц or ТС look the same in Latin.',
    noticeLatin:
      'The code lines leave out accents and hyphens and write Ü as UE. Correct your names to the printed spelling.',
    noticeTruncated:
      'Your name fills the whole code line, so it may be cut short. Compare it with the printed name.',
    noticeNameUnsure: 'Check the spelling of your name against the document.',
    noticeSex: 'Your document does not say M or F. Choose one below.',
    noticeIssueDeduced:
      'The date of issue was worked out from the expiry date in the code lines. Check it against your document.',
    noticeIssueType: 'Type the date of issue printed on your document.',
    noticeEgnMissing: 'Your ЕГН could not be read. Type it below.',
    noticeEgnChecksum: 'Check your ЕГН: its last digit does not match.',
    noticeCitizenship:
      'Your document does not show your citizenship. Choose it below.',
    noticeResidencePermit:
      'This looks like a residence permit. Your host will check how to register it.',
    noticeNotPassportOrCard:
      'This is not a passport or an ID card. Scan one of those, or type the details below.',
    noticeIssuingCountry: 'Choose the country that issued your document.',
    noticeBirthDate:
      'Your document does not give a full date of birth. Type it below.',
    noticeBirthYear: 'Check the year of birth.',
    noticeDocumentNumber:
      'The document number is longer than the register allows. Check it.',
    noticeSingleName:
      'Your document gives only one name. Fill in both a first and a last name.',
    noticeNoName: 'No name was read. Type your names below.',
    noticeNotVerified: 'Some details may be misread. Check them carefully.',
    issuePickLabel: 'Which date of issue is printed on your document?',
    issuePickHint: 'Two dates fit the expiry date.',
    issuePickNone: 'Neither: I will type it',
    licencesLink: 'Open-source notices',
  },
  bg: {
    scanTitle: 'Сканирайте документа',
    scanIntro: 'Снимайте документа или попълнете данните си по-долу.',
    privacy: 'Снимката се обработва на устройството и не се запазва.',
    chooseId: 'Лична карта',
    chooseIdHint: 'Гръб · 3 реда с <<<',
    choosePassport: 'Паспорт',
    choosePassportHint: 'Страница със снимка · 2 реда с <<<',
    loading: 'Скенерът се зарежда…',
    loadFailed:
      'Скенерът не се зареди. Проверете връзката и опитайте отново или въведете данните по-долу.',
    tryAgain: 'Опитайте отново',
    blockedTitle: 'Отворете тази страница в браузъра си, за да сканирате',
    blockedText:
      'Браузърът на това приложение не позволява на страницата да ползва камерата. Копирайте връзката, отворете я в Safari или Chrome и сканирайте там. Или въведете данните по-долу.',
    deniedText:
      'Камерата е блокирана за тази страница. Копирайте връзката и я отворете в Safari или Chrome или разрешете камерата в настройките на браузъра. Или въведете данните по-долу.',
    copyLink: 'Копирайте връзката',
    linkCopied: 'Връзката е копирана. Поставете я в браузъра си.',
    copyFailed:
      'Не успяхме да копираме. Задръжте адресната лента, за да копирате връзката.',
    missingText: 'На това устройство няма камера. Въведете данните по-долу.',
    busyText:
      'Камерата се ползва от друго приложение. Затворете го и опитайте отново или въведете данните по-долу.',
    errorText:
      'Камерата не се включи. Опитайте отново или въведете данните по-долу.',
    stoppedText:
      'Камерата спря (може би друго приложение я ползва). Опитайте отново или въведете данните по-долу.',
    cameraTitle: 'Камера за документа',
    stepBack: 'Гърбът на личната карта',
    stepPage: 'Страницата със снимката в паспорта',
    closeCamera: 'Затворете камерата',
    torch: 'Светлина',
    shutter: 'Снимайте',
    retry: 'Снимайте отново',
    cardLines: '3 реда с <<<',
    pageLines: '2 реда с <<<',
    hintStarting: 'Камерата се включва…',
    hintPreparing: 'Четецът се подготвя…',
    hintPreparingPercent: 'Четецът се подготвя… {percent}%',
    hintFindId: 'Подравнете трите реда на гърба на картата',
    hintFindPassport: 'Подравнете двата реда под снимката в паспорта',
    hintDark: 'Преместете се на по-светло място',
    hintGlare: 'Наклонете леко, за да няма отблясъци',
    hintDetail: 'Заснемане…',
    hintFocus: 'Изчакайте редовете да се виждат ясно',
    hintPageRetake: 'Запълнете рамката и фокусирайте двата реда',
    hintPageCloser: 'Приближете, за да запълните полето с двата реда',
    hintCloser: 'Приближете малко',
    hintFurther: 'Отдалечете малко',
    hintStraighten: 'Дръжте документа изправен в рамката',
    hintSteady: 'Задръжте, докато текстът се вижда ясно',
    hintRead: 'Задръжте неподвижно и снимайте',
    hintManual: 'Разчитане на снимката…',
    hintManualFailed: 'Проверете дали всички редове са в полето',
    hintFailed: 'Четецът спря. Проверете връзката и опитайте отново.',
    hintDone: 'Документът е разчетен',
    filledTitle: 'Попълнено от документа ви',
    filledText:
      'Сверете всяко поле с документа, преди да натиснете „Запази госта“.',
    scanAgain: 'Сканирайте отново',
    noticeCyrillic:
      'Имената ви са изписани на кирилица от латиницата в кодовите редове. Проверете всяка буква: А или Ъ, Й или Ь, Ц или ТС на латиница изглеждат еднакво.',
    noticeLatin:
      'Кодовите редове изпускат ударенията и тиретата и пишат Ü като UE. Поправете имената си както са отпечатани.',
    noticeTruncated:
      'Името ви заема целия кодов ред и може да е съкратено. Сравнете го с отпечатаното име.',
    noticeNameUnsure: 'Сравнете изписването на името си с документа.',
    noticeSex: 'В документа ви няма M или F. Изберете по-долу.',
    noticeIssueDeduced:
      'Датата на издаване е изчислена от датата на валидност в кодовите редове. Сверете я с документа.',
    noticeIssueType: 'Въведете датата на издаване, отпечатана в документа.',
    noticeEgnMissing: 'ЕГН не се прочете. Въведете го по-долу.',
    noticeEgnChecksum: 'Проверете ЕГН: последната цифра не съвпада.',
    noticeCitizenship:
      'В документа ви не е посочено гражданство. Изберете го по-долу.',
    noticeResidencePermit:
      'Това прилича на разрешение за пребиваване. Домакинът ви ще провери как да го регистрира.',
    noticeNotPassportOrCard:
      'Това не е паспорт или лична карта. Сканирайте някой от тях или въведете данните по-долу.',
    noticeIssuingCountry: 'Изберете държавата, издала документа ви.',
    noticeBirthDate:
      'В документа ви няма пълна дата на раждане. Въведете я по-долу.',
    noticeBirthYear: 'Проверете годината на раждане.',
    noticeDocumentNumber:
      'Номерът на документа е по-дълъг, отколкото регистърът позволява. Проверете го.',
    noticeSingleName:
      'В документа ви има само едно име. Попълнете и собствено, и фамилно име.',
    noticeNoName: 'Не се прочете име. Въведете имената си по-долу.',
    noticeNotVerified:
      'Някои данни може да са прочетени грешно. Проверете ги внимателно.',
    issuePickLabel: 'Коя дата на издаване е отпечатана в документа ви?',
    issuePickHint: 'Две дати отговарят на датата на валидност.',
    issuePickNone: 'Нито една: ще я въведа',
    licencesLink: 'Лицензи на отворения код',
  },
})

export type ScannerT = Translate<(typeof scannerMessages)['en']>
