// The guest access page's words (English and Bulgarian): door code, entrance instructions, backup lockbox code,
// "Code not working?" and the night contact.
import { defineCatalogue } from '#/ui'

export const accessMessages = defineCatalogue({
  en: {
    kicker: 'Your way in',
    doorCodes: '{count} door codes',
    title: 'Access',
    codeChangedTitle: 'Your code has changed',
    codeChangedText:
      'Use the new code below. The old one no longer works. Save the new one on your phone.',
    preparingTitle: 'Your code is being prepared',
    preparingText:
      'It will appear here as soon as it is ready. Please check back in a little while.',
    afterCheckInTitle: 'Your door code appears after check-in',
    afterCheckInText:
      'Check in online first. The code then shows here, and you can save it on your phone.',
    checkInButton: 'Start check-in',
    waitingTitle: 'We are confirming your apartment',
    waitingText:
      'The host will message you as soon as it is settled. The door code and the apartment notes wait until then.',
    noAccessTitle: 'No access details to show',
    noAccessText:
      'There is nothing to show for this booking. Please check the messages from your host.',
    saveTitle: 'Save your code on your phone',
    saveCodesTitle: 'Save all your codes on your phone',
    saveText:
      'Take a screenshot, or choose “Add to Home Screen” in your browser menu. Some browsers forget pages, and the door may have no signal.',
    saving: 'Saving this page on your phone…',
    saved: 'This page is saved on your phone and opens without internet.',
    staySaved:
      'Your whole stay is saved on your phone: this page, the home page and the guides open without internet.',
    offlineCopy:
      'Slow or no connection: this is the copy saved earlier. The code may have changed since.',
    savedCopyTitle: 'Slow or no connection',
    savedCopyText:
      'This is the copy saved earlier, so the code may have changed since. Check for a new one.',
    reloadButton: 'Check for a new code',
    contactTitle: 'Cannot get in?',
    contactChatText:
      'Cannot check in online or get in? You can write to the host in the booking chat at any time.',
    saveFailed:
      'This browser could not save the page. Please take a screenshot of the code.',
    backupTitle: 'Backup code',
    backupInstructions: 'Another way in',
    backupReasonNotConfirmed:
      'Your door code is not ready yet. Use this way in until it appears.',
    backupReasonShownBefore: 'Use this only if the door code does not work.',
    notWorkingButton: 'Code not working?',
    dialogTitle: 'Code not working?',
    dialogText:
      'Call your host now. You can also alert them here and check for another way in.',
    phoneLabel: 'Night contact',
    callButton: 'Call the host',
    noPhone: 'No night contact is set. Write to the host in the booking chat.',
    reportButton: 'Tell the host and check for another way in',
    checkingBackup: 'Checking for another way in…',
    retryBackup: 'Check again for another way in',
    showInstructionsButton: 'Show entry instructions',
    reportedText: 'The host has been told.',
    alreadyText:
      'The host was told a moment ago. If you have not heard back, call your host now.',
    notAvailableText:
      'This works from the day of arrival, during your stay. Before that, the code is not active yet.',
    unavailableText:
      'We could not reach the host from here. Please call the number above.',
    offlineText: 'No connection. Please call the number above.',
    showBackupButton: 'Show the backup code',
    closeButton: 'Close',
  },
  bg: {
    kicker: 'Вашият вход',
    doorCodes: '{count} кода за достъп',
    title: 'Достъп',
    codeChangedTitle: 'Кодът Ви е сменен',
    codeChangedText:
      'Използвайте новия код по-долу. Старият вече не работи. Запазете новия на телефона си.',
    preparingTitle: 'Кодът Ви се подготвя',
    preparingText:
      'Ще се появи тук веднага щом е готов. Моля, заходете отново след малко.',
    afterCheckInTitle: 'Кодът за вратата се появява след регистрацията',
    afterCheckInText:
      'Първо се регистрирайте онлайн. Тогава кодът се показва тук и можете да го запазите на телефона си.',
    checkInButton: 'Започнете регистрацията',
    waitingTitle: 'Уточняваме Вашия апартамент',
    waitingText:
      'Домакинът ще Ви пише, щом всичко е готово. Кодът за вратата и бележките за апартамента изчакват дотогава.',
    noAccessTitle: 'Няма данни за достъп',
    noAccessText:
      'За тази резервация няма какво да се покаже. Моля, проверете съобщенията от домакина.',
    saveTitle: 'Запазете кода на телефона си',
    saveCodesTitle: 'Запазете всички кодове на телефона си',
    saveText:
      'Направете екранна снимка или изберете „Добавяне към началния екран“ от менюто на браузъра. Някои браузъри забравят страниците, а пред вратата може да няма сигнал.',
    saving: 'Страницата се запазва на телефона Ви…',
    saved: 'Тази страница е запазена на телефона Ви и се отваря без интернет.',
    staySaved:
      'Целият Ви престой е запазен на телефона Ви: тази страница, началната страница и упътванията се отварят без интернет.',
    offlineCopy:
      'Бавна връзка или няма връзка: виждате копието, запазено по-рано. Възможно е кодът да е сменен оттогава.',
    savedCopyTitle: 'Бавна връзка или няма връзка',
    savedCopyText:
      'Виждате копието, запазено по-рано, затова кодът може да е сменен оттогава. Проверете за нов.',
    reloadButton: 'Провери за нов код',
    contactTitle: 'Не можете да влезете?',
    contactChatText:
      'Не можете да се регистрирате онлайн или да влезете? Пишете на домакина в чата на резервацията по всяко време.',
    saveFailed:
      'Този браузър не успя да запази страницата. Моля, направете екранна снимка на кода.',
    backupTitle: 'Резервен код',
    backupInstructions: 'Друг начин за влизане',
    backupReasonNotConfirmed:
      'Кодът за вратата още не е готов. Дотогава използвайте този начин за влизане.',
    backupReasonShownBefore:
      'Използвайте го само ако кодът за вратата не работи.',
    notWorkingButton: 'Кодът не работи?',
    dialogTitle: 'Кодът не работи?',
    dialogText:
      'Обадете се на домакина веднага. Можете и да го уведомите оттук и да проверите за друг начин за влизане.',
    phoneLabel: 'Нощен контакт',
    callButton: 'Обадете се на домакина',
    noPhone:
      'Няма зададен нощен контакт. Пишете на домакина в чата на резервацията.',
    reportButton: 'Уведоми домакина и провери за друг начин за влизане',
    checkingBackup: 'Проверяваме за друг начин за влизане…',
    retryBackup: 'Провери отново за друг начин за влизане',
    showInstructionsButton: 'Покажи инструкциите за влизане',
    reportedText: 'Домакинът е уведомен.',
    alreadyText:
      'Домакинът беше уведомен преди малко. Ако още нямате отговор, обадете му се сега.',
    notAvailableText:
      'Това работи от деня на пристигане, по време на престоя. Преди това кодът още не е активен.',
    unavailableText:
      'Не успяхме да се свържем с домакина оттук. Моля, обадете се на номера по-горе.',
    offlineText: 'Няма връзка. Моля, обадете се на номера по-горе.',
    showBackupButton: 'Покажи резервния код',
    closeButton: 'Затвори',
  },
})
