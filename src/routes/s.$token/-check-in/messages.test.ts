import { describe, expect, test } from 'vitest'
import { catalogueProblems, translator } from '#/ui'
import { bookedParty, checkInMessages, issueMessage } from './messages'

// Every code the check-in rules can return (validate-guest.ts, identity.ts, guest-dates.ts).
const ERROR_CODES = [
  'required',
  'not_allowed',
  'name_not_cyrillic',
  'name_not_latin',
  'name_too_long',
  'egn_invalid',
  'birth_date_in_future',
  'issued_on_in_future',
  'issued_before_birth',
  'date_invalid',
  'sex_invalid',
  'country_invalid',
  'document_type_invalid',
  'document_number_invalid',
  'document_number_too_long',
  'arrival_before_stay',
  'arrival_after_stay',
  'departure_before_stay',
  'departure_after_stay',
  'departure_not_after_arrival',
]
const WARNING_CODES = [
  'recommended_missing',
  'name_has_diacritics',
  'egn_checksum_mismatch',
  'egn_birth_date_unreadable',
  'egn_birth_date_mismatch',
  'egn_sex_mismatch',
  'birth_date_implausible',
]

describe('the check-in catalogue', () => {
  test('has both languages for every key and the same placeholders', () => {
    expect(catalogueProblems(checkInMessages)).toEqual([])
  })

  test.each(['en', 'bg'] as const)(
    'has its own text for every error and warning code in %s',
    (locale) => {
      const t = translator(checkInMessages, locale)
      const general = t('err_invalid')
      for (const code of ERROR_CODES)
        expect(issueMessage(t, 'error', code), code).not.toBe(general)
      for (const code of WARNING_CODES)
        expect(issueMessage(t, 'warning', code), code).not.toBe(general)
    },
  )

  test('an unknown code gets the general message', () => {
    const t = translator(checkInMessages, 'en')
    expect(issueMessage(t, 'error', 'something_new')).toBe(t('err_invalid'))
  })
})

describe('bookedParty', () => {
  test.each([
    ['en', 2, 1, '2 adults, 1 child'],
    ['en', 1, 2, '1 adult, 2 children'],
    ['en', 3, 0, '3 adults'],
    ['en', 0, 2, '2 children'],
    ['en', 0, 0, '0 adults'],
    ['bg', 2, 1, '2 възрастни, 1 дете'],
    ['bg', 1, 3, '1 възрастен, 3 деца'],
    ['bg', 4, 0, '4 възрастни'],
  ] as const)(
    'in %s: %i adults and %i children read "%s"',
    (locale, adults, children, text) => {
      expect(
        bookedParty(translator(checkInMessages, locale), adults, children),
      ).toBe(text)
    },
  )
})
