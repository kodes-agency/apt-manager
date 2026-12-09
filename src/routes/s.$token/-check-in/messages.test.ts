import { describe, expect, test } from 'vitest'
import { FIELD_ERROR_CODES, FIELD_WARNING_CODES } from '#/modules/check-in'
import { catalogueProblems, translator } from '#/ui'
import { bookedParty, checkInMessages, issueMessage } from './messages'

// The codes the module lists that have no words of their own: they show the general message.
const GENERAL_ONLY = new Set<string>(['invalid', 'entry_method_invalid'])

describe('the check-in catalogue', () => {
  test('has both languages for every key and the same placeholders', () => {
    expect(catalogueProblems(checkInMessages)).toEqual([])
  })

  test.each(['en', 'bg'] as const)(
    'has its own text for every error and warning code in %s',
    (locale) => {
      const t = translator(checkInMessages, locale)
      const general = t('err_invalid')
      for (const code of FIELD_ERROR_CODES.filter((c) => !GENERAL_ONLY.has(c)))
        expect(issueMessage(t, 'error', code), code).not.toBe(general)
      for (const code of FIELD_WARNING_CODES)
        expect(issueMessage(t, 'warning', code), code).not.toBe(general)
    },
  )

  test('an unknown code, or one the guest cannot fix on a field, gets the general message', () => {
    const t = translator(checkInMessages, 'en')
    expect(issueMessage(t, 'error', 'something_new')).toBe(t('err_invalid'))
    expect(issueMessage(t, 'warning', 'something_new')).toBe(t('err_invalid'))
    expect(issueMessage(t, 'error', 'constructor')).toBe(t('err_invalid'))
    expect(issueMessage(t, 'error', 'entry_method_invalid')).toBe(
      t('err_invalid'),
    )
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
