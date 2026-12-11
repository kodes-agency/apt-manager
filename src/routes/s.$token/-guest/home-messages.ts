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
      'Registering your stay is required by Bulgarian law. Do it before you arrive, and your door code then appears on your phone.',
    checkInButton: 'Start check-in',
    checkInOtherWay:
      'If you cannot or would rather not check in online, write to the host in the booking chat. They can let you in another way.',
    seeCodeTitle: 'See your door code',
    seeCodeText:
      'Open the Access page to see your code and save it on your phone, so that it works at the door without internet.',
    accessButton: 'Open the Access page',
    checkedInTitle: 'Check-in is done',
    checkedInText:
      'We are confirming your apartment. The host will message you, and your door code follows.',
    enjoyTitle: 'Enjoy your stay',
    enjoyText:
      'Your door code is on the Access page. If anything is wrong, write to the host in the booking chat.',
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
    heldText:
      'Please check the messages from your host in the booking chat. Everything you need to know will be there.',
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
      'Регистрацията на престоя е задължителна по българското законодателство. Направете я преди пристигане и кодът за вратата ще се появи на телефона Ви.',
    checkInButton: 'Започнете регистрацията',
    checkInOtherWay:
      'Ако не можете или не искате да се регистрирате онлайн, пишете на домакина в чата на резервацията. Той може да Ви пусне по друг начин.',
    seeCodeTitle: 'Вижте кода за вратата',
    seeCodeText:
      'Отворете страницата „Достъп“, за да видите кода и да го запазите на телефона си, така че да работи пред вратата и без интернет.',
    accessButton: 'Към страницата „Достъп“',
    checkedInTitle: 'Регистрацията е готова',
    checkedInText:
      'Уточняваме Вашия апартамент. Домакинът ще Ви пише, а кодът за вратата следва.',
    enjoyTitle: 'Приятен престой',
    enjoyText:
      'Кодът за вратата е на страницата „Достъп“. Ако нещо не е наред, пишете на домакина в чата на резервацията.',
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
    heldText:
      'Моля, проверете съобщенията от домакина в чата на резервацията. Там ще намерите всичко, което трябва да знаете.',
  },
})
