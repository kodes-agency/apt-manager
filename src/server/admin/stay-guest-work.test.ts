// The owner's guest form: every error code the check-in rules can return reaches the owner as words, never as the
// bare code (the word map is keyed by the code list, so a new code also fails to compile until it has words).
import { describe, expect, test } from 'vitest'
import { FIELD_ERROR_CODES } from '#/modules/check-in'
import { fieldErrorWords } from './stay-guest-work'

describe('fieldErrorWords', () => {
  test.each(FIELD_ERROR_CODES)(
    'puts %s in words with the field label',
    (code) => {
      const { field, message } = fieldErrorWords({
        field: 'documentNumber',
        code,
      })
      expect(field).toBe('documentNumber')
      expect(message).toMatch(/^Document number [a-z].*\.$/)
      expect(message).not.toContain(`(${code})`)
      expect(message).not.toContain('_')
    },
  )
})
