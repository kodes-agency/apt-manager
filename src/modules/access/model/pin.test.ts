import { describe, expect, test } from 'vitest'
import { at, digitsSource } from './test-fixtures.test-support'
import {
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  generatePin,
  isTrivialPin,
  reusablePin,
} from './pin'
import { cryptoPinRandom } from '../pin-random'

describe('isTrivialPin', () => {
  test.each([
    '000000',
    '777777',
    '123456',
    '654321',
    '890123',
    '210987',
    '121212',
    '123123',
    '12341234',
    '000000000000',
  ])('%s is trivial', (pin) => {
    expect(isTrivialPin(pin)).toBe(true)
  })

  test.each(['480215', '902731', '11223344', '061938', '123457'])(
    '%s is not trivial',
    (pin) => {
      expect(isTrivialPin(pin)).toBe(false)
    },
  )
})

describe('generatePin', () => {
  test('makes access.pin_length digits from the injected random source', () => {
    const result = generatePin({
      length: 6,
      random: digitsSource('480215'),
      taken: new Set(),
    })
    expect(result).toEqual({ ok: true, value: '480215' })
  })

  test('keeps leading zeros (a PIN is a string of digits)', () => {
    const result = generatePin({
      length: 6,
      random: digitsSource('061938'),
      taken: new Set(),
    })
    expect(result).toEqual({ ok: true, value: '061938' })
  })

  test('draws again when the PIN is trivial or already taken on that keypad', () => {
    const result = generatePin({
      length: 6,
      random: digitsSource('123456' + '480215' + '902731'),
      taken: new Set(['480215']),
    })
    expect(result).toEqual({ ok: true, value: '902731' })
  })

  test('gives up with an error instead of looping forever', () => {
    const result = generatePin({
      length: 6,
      random: () => 7,
      taken: new Set(),
    })
    expect(result).toEqual({ ok: false, error: 'no_free_pin' })
  })

  test.each([0, 5, 13, 6.5, Number.NaN])(
    'rejects length %s (SwitchBot allows 6 to 12)',
    (length) => {
      const result = generatePin({
        length,
        random: digitsSource('1'),
        taken: new Set(),
      })
      expect(result).toEqual({ ok: false, error: 'invalid_length' })
    },
  )

  test('the limits are the API limits', () => {
    expect([PIN_MIN_LENGTH, PIN_MAX_LENGTH]).toEqual([6, 12])
  })

  test('12 digits work', () => {
    const result = generatePin({
      length: 12,
      random: digitsSource('480215902731'),
      taken: new Set(),
    })
    expect(result).toEqual({ ok: true, value: '480215902731' })
  })

  test('the crypto source gives digits in range', () => {
    const draws = Array.from({ length: 200 }, () => cryptoPinRandom(10))
    expect(draws.every((d) => Number.isInteger(d) && d >= 0 && d < 10)).toBe(
      true,
    )
  })
})

describe('reusablePin (decision 67)', () => {
  const shown = {
    pin: '480215',
    chatSentAt: null,
    firstShownAt: at('2027-01-05T10:00:00Z'),
    accessPointId: 'ap-a11-door',
  }

  test('a PIN sent only by chat moves to the other door', () => {
    const sent = {
      ...shown,
      firstShownAt: null,
      chatSentAt: shown.firstShownAt,
    }
    expect(reusablePin(sent, 'ap-a10-door', new Set())).toBe('480215')
  })

  test('a shown PIN moves to the other door (room move)', () => {
    expect(reusablePin(shown, 'ap-a10-door', new Set())).toBe('480215')
  })

  test('not on the same door until P0.1 step 14 says a listed PIN can be reused', () => {
    expect(reusablePin(shown, 'ap-a11-door', new Set())).toBeNull()
  })

  test('not when another live code on the target keypad already has it', () => {
    expect(reusablePin(shown, 'ap-a10-door', new Set(['480215']))).toBeNull()
  })

  test('a PIN never shown is not reused: a fresh one costs the guest nothing', () => {
    expect(
      reusablePin({ ...shown, firstShownAt: null }, 'ap-a10-door', new Set()),
    ).toBeNull()
  })

  test('no PIN to reuse (could not be decrypted)', () => {
    expect(
      reusablePin({ ...shown, pin: null }, 'ap-a10-door', new Set()),
    ).toBeNull()
  })
})
