// The guidebook's own words on the guest pages (English and Bulgarian): the home page's list, the guide page and the
// blocks. The guide texts themselves come from the owner.
import { defineCatalogue } from '#/ui'

export const guideMessages = defineCatalogue({
  en: {
    shelfKicker: 'Your guidebook',
    shelfTitle: 'Guides for your stay',
    shelfAfterCheckIn: 'More guides may appear here once you have checked in.',
    categoryBuilding: 'The building',
    categoryEntrance: 'Getting in',
    categoryArea: 'The area',
    categoryApartment: 'Your apartment',
    categoryCheckOut: 'Check-out',
    openGuide: 'Read',
    progress: '{done} of {total} done',
    openPhoto: 'Enlarge photo {number} of {total}',
    photo: 'Photo {number} of {total}',
    closePhoto: 'Close photo',
    nextPhoto: 'Next photo',
    previousPhoto: 'Previous photo',
    zoom: 'Zoom in',
    fit: 'Fit to screen',
    loadingPhoto: 'Loading photo…',
    missingPhoto: 'Photo unavailable.',
    retry: 'Try again',
    backHome: 'Back to your stay',
    notFoundTitle: 'This guide is not available',
    notFoundText:
      'It may not be open yet at this point of your stay, or it has been taken down. The guides you can read now are on the home page.',
    stepLabel: 'Step {number}',
    checklistHint: 'Tick each one as you go. Nothing is sent to the host.',
    copy: 'Copy',
    copyLabel: 'Copy {label}',
    copied: 'Copied',
    copyFailed: 'Could not copy. Press and hold the text to copy it.',
    newTab: '(opens in a new tab)',
    incompleteOffline:
      'This guide may be incomplete offline. Reopen it with an internet connection to save it in full.',
    savedOffline:
      'This guide is saved on your phone and opens without internet.',
    staySavedOffline:
      'Your whole stay is saved on your phone: every guide, your door code and the home page open without internet.',
    accessGuide: 'Read the guide:',
  },
  bg: {
    shelfKicker: 'Вашият наръчник',
    shelfTitle: 'Упътвания за престоя',
    shelfAfterCheckIn:
      'След регистрацията тук може да се появят още упътвания.',
    categoryBuilding: 'Сградата',
    categoryEntrance: 'Входът',
    categoryArea: 'Районът',
    categoryApartment: 'Вашият апартамент',
    categoryCheckOut: 'Напускане',
    openGuide: 'Прочетете',
    progress: 'Готови {done} от {total}',
    openPhoto: 'Увеличете снимка {number} от {total}',
    photo: 'Снимка {number} от {total}',
    closePhoto: 'Затворете снимката',
    nextPhoto: 'Следваща снимка',
    previousPhoto: 'Предишна снимка',
    zoom: 'Увеличете',
    fit: 'Побиране в екрана',
    loadingPhoto: 'Снимката се зарежда…',
    missingPhoto: 'Снимката е недостъпна.',
    retry: 'Опитайте отново',
    backHome: 'Обратно към престоя',
    notFoundTitle: 'Това упътване не е достъпно',
    notFoundText:
      'Може още да не е отворено на този етап от престоя или да е премахнато. Упътванията, които можете да прочетете сега, са на началната страница.',
    stepLabel: 'Стъпка {number}',
    incompleteOffline:
      'Част от упътването може да липсва офлайн. Отворете го отново с интернет връзка, за да го запазите изцяло.',
    checklistHint:
      'Отбележете всяко, докато вървите. Нищо не се изпраща на домакина.',
    copy: 'Копирай',
    copyLabel: 'Копирай: {label}',
    copied: 'Копирано',
    copyFailed:
      'Не успяхме да копираме. Задръжте пръст върху текста, за да го копирате.',
    newTab: '(отваря се в нов раздел)',
    savedOffline:
      'Това упътване е запазено на телефона Ви и се отваря и без интернет.',
    staySavedOffline:
      'Целият Ви престой е запазен на телефона Ви: всички упътвания, кодът за вратата и началната страница се отварят без интернет.',
    accessGuide: 'Прочетете упътването:',
  },
})
