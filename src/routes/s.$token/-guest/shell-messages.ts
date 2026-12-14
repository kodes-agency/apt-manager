// The guest layout's words: navigation and the one page every dead link gets (decision 119). English and
// Bulgarian; the catalogue is checked in shell-messages.test.ts.
import { PROPERTY_BRAND, PROPERTY_CITY } from '#/shared/brand'
import { defineCatalogue } from '#/ui'

export const shellMessages = defineCatalogue({
  en: {
    navLabel: 'Your stay',
    navHome: 'Home',
    navCheckIn: 'Check-in',
    navAccess: 'Access',
    brandNote: PROPERTY_CITY.en,
    footer: `${PROPERTY_BRAND} · ${PROPERTY_CITY.en}`,
    unavailableKicker: 'Page not found',
    unavailableTitle: 'This page is not available',
    unavailableText:
      'The link may be wrong or no longer valid. If you have a booking, please use the link in the message from your host.',
  },
  bg: {
    navLabel: 'Вашият престой',
    navHome: 'Начало',
    navCheckIn: 'Регистрация',
    navAccess: 'Достъп',
    brandNote: PROPERTY_CITY.bg,
    footer: `${PROPERTY_BRAND} · ${PROPERTY_CITY.bg}`,
    unavailableKicker: 'Страницата не е намерена',
    unavailableTitle: 'Тази страница не е достъпна',
    unavailableText:
      'Линкът може да е грешен или вече да не е валиден. Ако имате резервация, използвайте линка от съобщението на домакина.',
  },
})
