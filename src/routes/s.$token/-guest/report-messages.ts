// The report page's words (English and Bulgarian): the form, the outcomes, the phone's outbox and the list of this
// stay's reports. Also the short "Report a problem" link the home and access pages show. Checked in
// report-messages.test.ts.
import { defineCatalogue } from '#/ui'
import type { GuestProblemView } from '#/server/guest/problems-work'

export type ReportCategory = GuestProblemView['category']

/** The order the categories are offered in (the problems module's list; the test keeps them equal). */
export const REPORT_CATEGORIES = [
  'door_access',
  'heating_cooling',
  'water',
  'electricity',
  'wifi',
  'appliance',
  'cleanliness',
  'other',
] as const satisfies readonly ReportCategory[]

export const CATEGORY_KEYS = {
  door_access: 'catDoorAccess',
  heating_cooling: 'catHeatingCooling',
  water: 'catWater',
  electricity: 'catElectricity',
  wifi: 'catWifi',
  appliance: 'catAppliance',
  cleanliness: 'catCleanliness',
  other: 'catOther',
} as const satisfies Record<ReportCategory, string>

/** The text box's limit, as the server checks it (src/modules/problems/model/report.ts). */
export const MESSAGE_MAX = 2000

export const reportMessages = defineCatalogue({
  en: {
    kicker: 'During your stay',
    title: 'Report a problem',
    lede: 'Tell the host what is wrong. The host gets it at once, also at night.',
    linkText: 'Report a problem',
    linkHint: 'Something not working? Tell the host here.',
    closedTitle: 'Reporting opens on your arrival day',
    closedText: 'Until then, please write to the host in the booking chat.',
    doorHint:
      'Door code not working? Use “Code not working?” on the Access page: it also shows the backup code.',
    accessLink: 'Go to Access',
    categoryLabel: 'What is it about?',
    messageLabel: 'What happened?',
    messageHint:
      'A few words are enough: where, what you see, since when. Up to 2000 characters.',
    sendButton: 'Send to the host',
    errorCategory: 'Choose what it is about.',
    errorMessage: 'Write a few words about the problem.',
    errorTooLong: 'Please keep it under 2000 characters.',
    sentTitle: 'The host has been told',
    sentText: '{category} · sent {time}',
    savedTitle: 'Saved on your phone',
    savedText:
      'It will be sent when you are online. You can close this page; it is sent the next time you open your stay pages with a connection.',
    savedServerText:
      'We could not send it just now. It is kept on your phone and we will try again shortly; you can close this page.',
    lostTitle: 'Not sent',
    lostText:
      'There is no connection and this browser could not keep the report. Please try again when you are online, or write in the booking chat.',
    rateLimitedTitle: 'Too many reports today',
    rateLimitedText:
      'You have sent 10 reports today. Please write to the host in the booking chat.',
    notAvailableTitle: 'Reporting is closed',
    notAvailableText:
      'This booking cannot send reports now. Please write to the host in the booking chat.',
    invalidTitle: 'Not sent',
    invalidText: 'Please check the form and try again.',
    waitingTitle: 'Waiting on this phone',
    waitingText: 'These are sent as soon as you are online.',
    waitingItem: '{category} · saved {time}',
    refusedLater:
      'A report saved on this phone could not be sent. Please write to the host in the booking chat.',
    listTitle: 'Your reports',
    listEmpty: 'No reports yet.',
    listLabel: 'Your reports for this stay',
    statusOpen: 'Open',
    statusResolved: 'Resolved',
    sentAt: 'Sent {time}',
    resolvedAt: 'resolved {time}',
    catDoorAccess: 'Door or access',
    catHeatingCooling: 'Heating or cooling',
    catWater: 'Water',
    catElectricity: 'Electricity',
    catWifi: 'Wi-Fi',
    catAppliance: 'Appliance',
    catCleanliness: 'Cleanliness',
    catOther: 'Something else',
  },
  bg: {
    kicker: 'По време на престоя',
    title: 'Съобщете за проблем',
    lede: 'Кажете на домакина какво не е наред. Домакинът го получава веднага, и през нощта.',
    linkText: 'Съобщете за проблем',
    linkHint: 'Нещо не работи? Кажете на домакина тук.',
    closedTitle: 'Съобщенията се отварят в деня на пристигане',
    closedText: 'Дотогава, моля, пишете на домакина в чата на резервацията.',
    doorHint:
      'Кодът за вратата не работи? Използвайте „Кодът не работи?“ на страницата „Достъп“: там е и резервният код.',
    accessLink: 'Към „Достъп“',
    categoryLabel: 'За какво се отнася?',
    messageLabel: 'Какво се случи?',
    messageHint:
      'Няколко думи са достатъчни: къде, какво виждате, от кога. До 2000 знака.',
    sendButton: 'Изпратете на домакина',
    errorCategory: 'Изберете за какво се отнася.',
    errorMessage: 'Напишете няколко думи за проблема.',
    errorTooLong: 'Моля, до 2000 знака.',
    sentTitle: 'Домакинът е уведомен',
    sentText: '{category} · изпратено {time}',
    savedTitle: 'Запазено на телефона Ви',
    savedText:
      'Ще бъде изпратено, когато сте онлайн. Можете да затворите страницата; изпраща се следващия път, когато отворите страниците на престоя с връзка.',
    savedServerText:
      'Не успяхме да го изпратим в момента. Запазено е на телефона Ви и ще опитаме отново скоро; можете да затворите страницата.',
    lostTitle: 'Не е изпратено',
    lostText:
      'Няма връзка и този браузър не можа да запази съобщението. Опитайте отново, когато сте онлайн, или пишете в чата на резервацията.',
    rateLimitedTitle: 'Твърде много съобщения днес',
    rateLimitedText:
      'Днес сте изпратили 10 съобщения. Моля, пишете на домакина в чата на резервацията.',
    notAvailableTitle: 'Съобщенията са затворени',
    notAvailableText:
      'За тази резервация сега не могат да се изпращат съобщения. Моля, пишете на домакина в чата на резервацията.',
    invalidTitle: 'Не е изпратено',
    invalidText: 'Моля, проверете формуляра и опитайте отново.',
    waitingTitle: 'Чакат на този телефон',
    waitingText: 'Изпращат се веднага щом сте онлайн.',
    waitingItem: '{category} · запазено {time}',
    refusedLater:
      'Съобщение, запазено на този телефон, не можа да бъде изпратено. Моля, пишете на домакина в чата на резервацията.',
    listTitle: 'Вашите съобщения',
    listEmpty: 'Още няма съобщения.',
    listLabel: 'Вашите съобщения за този престой',
    statusOpen: 'Отворено',
    statusResolved: 'Решено',
    sentAt: 'Изпратено {time}',
    resolvedAt: 'решено {time}',
    catDoorAccess: 'Врата или достъп',
    catHeatingCooling: 'Отопление или климатик',
    catWater: 'Вода',
    catElectricity: 'Ток',
    catWifi: 'Wi-Fi',
    catAppliance: 'Уред',
    catCleanliness: 'Чистота',
    catOther: 'Друго',
  },
})
