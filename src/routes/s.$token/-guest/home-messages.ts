// The guest home page's words (English and Bulgarian).
import { defineCatalogue } from '#/ui'

export const homeMessages = defineCatalogue({
  en: {
    kickerBefore: 'Before your arrival',
    kickerArrival: 'Arrival day',
    kickerDuring: 'During your stay',
    kickerAfter: 'After your stay',
    kickerDeparture: 'Departure day',
    rulesTitle: 'House rules',
    rulesAll: 'All rules',
    rulesVersion: 'Version {version}',
    rulesDone: 'Done',
    welcome: 'Welcome',
    welcomeApartment: 'Welcome to {apartment}',
    arrival: 'Arrival',
    departure: 'Departure',
    apartment: 'Apartment',
    apartmentPending: 'Being confirmed',
    confirmingTitle: 'We are confirming your apartment',
    confirmingText:
      'The host will message you as soon as it is settled. You can already check in. Your door code and the apartment notes follow once the apartment is confirmed.',
    nextStep: 'Next step',
    checkInTitle: 'Check in online',
    checkInText:
      'Bulgarian law requires all guests to register. Check in to see your access details.',
    checkInButton: 'Start check-in',
    checkInOtherWay:
      'If you cannot or would rather not check in online, write to the host in the booking chat. They can let you in another way.',
    checkInOtherWayDirect:
      'If you cannot or would rather not check in online, contact your host. They can let you in another way.',
    seeCodeTitle: 'How to get in',
    seeCodeText:
      'Open Access for your door codes. Save the page on your phone so you can use it without internet.',
    accessButton: 'Open Access',
    checkedInTitle: 'Check-in is done',
    checkedInText:
      'We are confirming your apartment. The host will message you, and your door code follows.',
    enjoyTitle: 'Enjoy your stay',
    enjoyText:
      'You’ll find your door codes under Access. We’re here if you need anything.',
    checkOutTitle: 'Check out by {time}',
    checkOutTitleToday: 'Check out today',
    checkOutText: 'We hope you enjoyed your stay.',
    checkOutGuides: 'Before you leave',
    askEarlyOrLate: 'Early check-in or late check-out?',
    askLate: 'Need a late check-out?',
    askLateOrLeftBehind: 'Late check-out or something left behind?',
    askInChat: 'Ask in the booking chat.',
    askWriteToUs: 'Write to us',
    askWriteToHost: 'Write to the host.',
    thanksTitle: 'Thank you for staying with us',
    thanksText:
      'We hope you enjoyed your stay and will be glad to welcome you again.',
    directionsTitle: 'Getting here',
    heldTitle: 'This booking has changed',
    heldText: 'Please check the latest messages from your host for details.',
  },
  bg: {
    kickerBefore: 'Преди пристигането',
    kickerArrival: 'Денят на пристигане',
    kickerDuring: 'По време на престоя',
    kickerAfter: 'След престоя',
    kickerDeparture: 'Денят на напускане',
    rulesTitle: 'Правила за дома',
    rulesAll: 'Всички правила',
    rulesVersion: 'Версия {version}',
    rulesDone: 'Готово',
    welcome: 'Добре дошли',
    welcomeApartment: 'Добре дошли в {apartment}',
    arrival: 'Пристигане',
    departure: 'Напускане',
    apartment: 'Апартамент',
    apartmentPending: 'Уточнява се',
    confirmingTitle: 'Уточняваме Вашия апартамент',
    confirmingText:
      'Домакинът ще Ви пише, щом всичко е готово. Вече можете да се регистрирате. Кодът за вратата и бележките за апартамента следват, когато апартаментът бъде потвърден.',
    nextStep: 'Следваща стъпка',
    checkInTitle: 'Регистрирайте се онлайн',
    checkInText:
      'По закон всички гости трябва да се регистрират. След това ще видите как да влезете.',
    checkInButton: 'Започнете регистрацията',
    checkInOtherWay:
      'Ако не можете или не искате да се регистрирате онлайн, пишете на домакина в чата на резервацията. Той може да Ви пусне по друг начин.',
    checkInOtherWayDirect:
      'Ако не можете или не искате да се регистрирате онлайн, свържете се с домакина. Той може да Ви пусне по друг начин.',
    seeCodeTitle: 'Как да влезете',
    seeCodeText:
      'В „Достъп“ ще намерите кодовете за вратите. Запазете страницата на телефона си, за да я отваряте и без интернет.',
    accessButton: 'Към „Достъп“',
    checkedInTitle: 'Регистрацията е готова',
    checkedInText:
      'Уточняваме Вашия апартамент. Домакинът ще Ви пише, а кодът за вратата следва.',
    enjoyTitle: 'Приятен престой',
    enjoyText:
      'Кодовете за вратите са в „Достъп“. Насреща сме, ако имате нужда от нещо.',
    checkOutTitle: 'Освободете апартамента до {time} ч.',
    checkOutTitleToday: 'Днес освобождавате апартамента',
    checkOutText: 'Надяваме се престоят да Ви е харесал.',
    checkOutGuides: 'Преди да тръгнете',
    askEarlyOrLate: 'Ранно настаняване или късно напускане?',
    askLate: 'Нужно Ви е късно напускане?',
    askLateOrLeftBehind: 'Късно напускане или забравена вещ?',
    askInChat: 'Попитайте в чата на резервацията.',
    askWriteToUs: 'Пишете ни',
    askWriteToHost: 'Пишете на домакина.',
    thanksTitle: 'Благодарим, че отседнахте при нас',
    thanksText:
      'Надяваме се престоят да Ви е харесал и ще се радваме да Ви посрещнем отново.',
    directionsTitle: 'Как да стигнете',
    heldTitle: 'Резервацията е променена',
    heldText: 'За подробности проверете последните съобщения от домакина.',
  },
})
