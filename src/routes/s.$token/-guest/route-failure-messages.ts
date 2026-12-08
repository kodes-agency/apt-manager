// The guest pages' error and not-found screens (English and Bulgarian): shown when a page could not load, or when the
// address under a stay link is not a page.
import { defineCatalogue } from '#/ui'

export const routeFailureMessages = defineCatalogue({
  en: {
    errorKicker: 'Something went wrong',
    errorTitle: 'This page could not load',
    errorText:
      'This is on our side. Try again in a moment. If it keeps failing, write to the host in the booking chat.',
    retryButton: 'Try again',
    notFoundKicker: 'Not found',
    notFoundTitle: 'There is no such page',
    notFoundText: 'Check the link, or go back to your stay.',
    homeButton: 'Back to your stay',
  },
  bg: {
    errorKicker: 'Нещо се обърка',
    errorTitle: 'Страницата не можа да се зареди',
    errorText:
      'Проблемът е от наша страна. Опитайте отново след малко. Ако не се оправи, пишете на домакина в чата на резервацията.',
    retryButton: 'Опитайте отново',
    notFoundKicker: 'Не е намерена',
    notFoundTitle: 'Няма такава страница',
    notFoundText: 'Проверете връзката или се върнете към престоя си.',
    homeButton: 'Назад към престоя',
  },
})
