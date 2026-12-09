import { describe, expect, test } from 'vitest'
import { codeMessageText } from './send-code-message'

const WINDOW = {
  startsAt: new Date('2027-01-10T13:00:00Z'),
  endsAt: new Date('2027-01-12T09:00:00Z'),
}
const CODES = [
  {
    name: 'Entrance',
    kind: 'building_entrance',
    pin: '482915',
    window: WINDOW,
  },
  { name: 'A10 door', kind: 'apartment_door', pin: '571938', window: WINDOW },
] as const

describe('codeMessageText', () => {
  test('English: every door with its code and the window in Sofia time', () => {
    expect(codeMessageText('en', CODES)).toBe(
      [
        'Your door code is ready.',
        'Entrance: 482915',
        'A10 door: 571938',
        'Valid from 10.01 15:00 until 12.01 11:00 (local time).',
      ].join('\n'),
    )
  })

  test('Bulgarian', () => {
    expect(codeMessageText('bg', CODES.slice(1))).toBe(
      [
        'Кодът за вратата е готов.',
        'A10 door: 571938',
        'Валиден от 10.01 15:00 до 12.01 11:00 (местно време).',
      ].join('\n'),
    )
  })

  test('codes with different windows: each code with its own window', () => {
    const later = {
      startsAt: new Date('2027-01-10T15:21:00Z'),
      endsAt: WINDOW.endsAt,
    }
    expect(
      codeMessageText('en', [
        CODES[0],
        {
          name: 'A10 door',
          kind: 'apartment_door',
          pin: '571938',
          window: later,
        },
      ]),
    ).toBe(
      [
        'Your door code is ready.',
        'Entrance: 482915',
        'Valid from 10.01 15:00 until 12.01 11:00 (local time).',
        'A10 door: 571938',
        'Valid from 10.01 17:21 until 12.01 11:00 (local time).',
      ].join('\n'),
    )
  })

  test.each([
    ['en', 'Apartment door: 571938'],
    ['bg', 'Врата на апартамента: 571938'],
  ] as const)(
    'a door with no name is called by its kind in the guest language (%s), never ": 1234"',
    (locale, line) => {
      const text = codeMessageText(locale, [
        { name: '  ', kind: 'apartment_door', pin: '571938', window: WINDOW },
      ])
      expect(text.split('\n')[1]).toBe(line)
      expect(text).not.toMatch(/^: /m)
    },
  )

  test('every point kind has a label in both languages', () => {
    for (const kind of [
      'apartment_door',
      'building_entrance',
      'lockbox',
      'other',
    ] as const) {
      for (const locale of ['en', 'bg'] as const) {
        const [, line] = codeMessageText(locale, [
          { name: '', kind, pin: '1234', window: WINDOW },
        ]).split('\n')
        expect(line).toMatch(/^\S.*: 1234$/)
      }
    }
  })
})
