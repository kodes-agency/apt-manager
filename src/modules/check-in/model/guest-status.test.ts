import { describe, expect, test } from 'vitest'
import { confirmGuest } from './guest-status'

const CONTEXT = { arrivalOn: '2027-03-10', today: '2027-03-01' }
const GERMAN = {
  firstName: 'Anna',
  lastName: 'Schmidt',
  birthDate: '1990-05-20',
  sex: 'F',
  citizenship: 'DE',
  documentType: 'PAS',
  documentNumber: 'C01X00T47',
  documentCountry: 'DE',
  documentIssuedOn: '2022-01-10',
}

describe('confirmGuest ("Save guest")', () => {
  test('a complete guest becomes confirmed, with the facts the guest row keeps readable', () => {
    const result = confirmGuest(GERMAN, CONTEXT)
    expect(result).toEqual({
      ok: true,
      value: {
        status: 'confirmed',
        isMinor: false,
        citizenshipGroup: 'eea_ch',
        warnings: [],
        identity: GERMAN,
      },
    })
  })

  test('a Kosovo citizen is confirmed in the other group (D9)', () => {
    const kosovar = {
      ...GERMAN,
      citizenship: 'XK',
      documentCountry: 'XK',
      documentIssuedOn: undefined,
    }
    const result = confirmGuest(kosovar, CONTEXT)
    expect(result.ok && result.value.citizenshipGroup).toBe('other')
  })

  test('returns the parsed identity, so the caller does not parse it twice', () => {
    const result = confirmGuest(
      { ...GERMAN, documentNumber: 'c01x 00t47', email: 'x@y.z' },
      CONTEXT,
    )
    expect(result.ok && result.value.identity).toEqual(GERMAN)
  })

  test('a child is flagged as a minor', () => {
    const child = { ...GERMAN, birthDate: '2015-01-02' }
    const result = confirmGuest(child, CONTEXT)
    expect(result.ok && result.value.isMinor).toBe(true)
  })

  test('an incomplete guest stays a draft: the errors come back and nothing is confirmed', () => {
    const result = confirmGuest(
      { ...GERMAN, documentNumber: undefined },
      CONTEXT,
    )
    expect(result).toEqual({
      ok: false,
      error: [{ field: 'documentNumber', code: 'required' }],
    })
  })

  test('warnings do not block confirmation but are passed on', () => {
    const result = confirmGuest({ ...GERMAN, lastName: 'Müller' }, CONTEXT)
    expect(result.ok && result.value.warnings).toEqual([
      { field: 'lastName', code: 'name_has_diacritics' },
    ])
  })
})

describe("confirmGuest with a later guest's own dates (decision 81, review M4)", () => {
  const stay = { arrivalOn: '2027-03-10', departureOn: '2027-03-14' }

  test('own dates inside the stay are confirmed', () => {
    const result = confirmGuest(GERMAN, {
      ...CONTEXT,
      arrivalOn: '2027-03-11',
      stayDates: stay,
      ownDates: { arrivalOn: '2027-03-11', departureOn: null },
    })
    expect(result.ok).toBe(true)
  })

  test.each([
    [{ arrivalOn: '2027-03-09' }, 'arrivalOn', 'arrival_before_stay'],
    [{ departureOn: '2027-03-15' }, 'departureOn', 'departure_after_stay'],
    [{ arrivalOn: '2027-03-14' }, 'departureOn', 'departure_not_after_arrival'],
  ] as const)(
    'own dates %j are refused with %s %s',
    (ownDates, field, code) => {
      const result = confirmGuest(GERMAN, {
        ...CONTEXT,
        stayDates: stay,
        ownDates,
      })
      expect(result).toEqual({ ok: false, error: [{ field, code }] })
    },
  )

  test('without stay dates the own dates are not checked (the caller has none)', () => {
    expect(confirmGuest(GERMAN, CONTEXT).ok).toBe(true)
  })
})
