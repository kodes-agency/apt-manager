import { describe, expect, test } from 'vitest'
import { buildDelContent, buildEstiContent, buildEstiRow } from './esti-content'
import type { ContentInput } from './esti-content'
import {
  A10,
  A11,
  BG_IDENTITY,
  DE_IDENTITY,
  STAY,
  guest,
} from './fixtures.test-support'
import { SAME_DAY_CHECK_OUT_TIME } from './open-questions'
import type { RowSnapshot } from './types'

function input(patch: Partial<ContentInput> = {}): ContentInput {
  return {
    stay: STAY,
    guest: guest('g1'),
    apartment: A10,
    ...patch,
  }
}

function content(patch: Partial<ContentInput> = {}) {
  const result = buildEstiContent(input(patch))
  if (!result.ok) throw new Error(`unexpected issue ${result.error.kind}`)
  return result.value
}

function issue(patch: Partial<ContentInput> = {}) {
  const result = buildEstiContent(input(patch))
  if (result.ok) throw new Error('expected an issue')
  return result.error
}

describe('buildEstiContent for a Bulgarian guest', () => {
  test('writes every column in the portal formats', () => {
    expect(content()).toEqual({
      placeUin: 'СФ-3РФ-1Ц9-А0',
      registrationDate: '10.01.2027 15:00',
      identityNumber: '8503070001',
      firstName: 'Иван',
      middleName: 'Петров',
      lastName: 'Иванов',
      birthDate: '07.03.1985',
      genderTypeCode: 'M',
      identityDocumentTypeCode: 'ICA',
      identityDocumentNumber: '123456789',
      identityDocumentCountryCode: 'BG',
      floor: '3',
      room: 'A10',
      checkInDate: '10.01.2027 15:00',
      checkOutDate: '13.01.2027 11:00',
      touristPackage: 'FALSE',
      avgNightPrice: '120.00',
    })
  })

  test('requires a 10-digit ЕГН', () => {
    const identity = { ...BG_IDENTITY, egn: '12345' }
    expect(issue({ guest: guest('g1', identity) })).toEqual({
      kind: 'invalid_value',
      field: 'egn',
    })
  })

  test('requires an ЕГН at all', () => {
    const identity = { ...BG_IDENTITY, egn: undefined }
    expect(issue({ guest: guest('g1', identity) }).kind).toBe('missing_field')
  })
})

describe('buildEstiContent for a foreign guest', () => {
  const foreign = guest('g2', DE_IDENTITY)

  test('leaves ЕГН and middle name empty', () => {
    const value = content({ guest: foreign })
    expect(value.identityNumber).toBe('')
    expect(value.middleName).toBe('')
    expect(value.identityDocumentTypeCode).toBe('PAS')
  })

  test('never sends a personal number (ЛНЧ) for a non-Bulgarian, as check-in never asks one', () => {
    const identity = { ...DE_IDENTITY, egn: '1234567890' }
    expect(content({ guest: guest('g2', identity) }).identityNumber).toBe('')
  })

  test('a Kosovo document (XK) is written like any other country (the ЕСТИ code is owner question O5)', () => {
    const identity = {
      ...DE_IDENTITY,
      citizenship: 'XK',
      documentCountry: 'XK',
    }
    expect(
      content({ guest: guest('g2', identity) }).identityDocumentCountryCode,
    ).toBe('XK')
  })

  test('a document with no date of issue printed writes the same row: the date is no ЕСТИ column', () => {
    const { documentIssuedOn: _none, ...undated } = DE_IDENTITY
    const identity = { ...undated, issueDateNotPrinted: 'yes' as const }
    expect(content({ guest: guest('g2', identity) })).toEqual(
      content({ guest: guest('g2', DE_IDENTITY) }),
    )
  })

  test('rejects a missing document for an adult', () => {
    const identity = {
      ...DE_IDENTITY,
      documentType: undefined,
      documentNumber: undefined,
    }
    expect(issue({ guest: guest('g2', identity) }).kind).toBe('missing_field')
  })
})

describe('child without a document', () => {
  const child = {
    ...DE_IDENTITY,
    birthDate: '2018-05-01',
    documentType: undefined,
    documentNumber: undefined,
    documentCountry: undefined,
    documentIssuedOn: undefined,
  }
  const childGuest = guest('g3', child)

  test('gets blank document columns and the citizenship as country by default', () => {
    const value = content({ guest: childGuest })
    expect(value.identityDocumentTypeCode).toBe('')
    expect(value.identityDocumentNumber).toBe('')
    expect(value.identityDocumentCountryCode).toBe('DE')
  })

  test('is blocked when the rule says block', () => {
    expect(
      issue({
        guest: childGuest,
        settings: { childWithoutDocumentRule: 'block' },
      }),
    ).toEqual({ kind: 'missing_field', field: 'document' })
  })

  test('a child with a document is written like anyone else', () => {
    const withDoc = {
      ...child,
      documentType: 'PAS' as const,
      documentNumber: 'X1',
      documentCountry: 'DE',
    }
    expect(
      content({ guest: guest('g3', withDoc) }).identityDocumentNumber,
    ).toBe('X1')
  })

  test('a Bulgarian child still needs the ЕГН typed by the parent', () => {
    const bgChild = {
      ...BG_IDENTITY,
      birthDate: '2018-05-01',
      documentType: undefined,
      documentNumber: undefined,
      documentCountry: undefined,
    }
    expect(content({ guest: guest('g4', bgChild) }).identityNumber).toBe(
      '8503070001',
    )
  })
})

describe('dates and times', () => {
  test('a guest added later uses their own dates', () => {
    const value = content({
      guest: guest('g5', BG_IDENTITY, {
        arrivalOn: '2027-01-11',
        departureOn: '2027-01-12',
      }),
    })
    expect(value.checkInDate).toBe('11.01.2027 15:00')
    expect(value.checkOutDate).toBe('12.01.2027 11:00')
    expect(value.registrationDate).toBe('11.01.2027 15:00')
  })

  test('uses the effective times the flow passes in', () => {
    const value = content({
      stay: {
        ...STAY,
        checkInTime: '10:30',
        checkOutTime: '16:00',
        checkInOverridden: true,
        checkOutOverridden: true,
      },
    })
    expect(value.checkInDate).toBe('10.01.2027 10:30')
    expect(value.checkOutDate).toBe('13.01.2027 16:00')
  })

  test.each([
    ['check-in', { checkInTime: null }],
    ['check-out', { checkOutTime: null }],
  ])('a %s time not set yet blocks with times_not_set', (_n, patch) => {
    expect(issue({ stay: { ...STAY, ...patch } })).toEqual({
      kind: 'times_not_set',
    })
  })

  test('leaving early moves the departure date', () => {
    expect(
      content({ stay: { ...STAY, leftEarlyOn: '2027-01-12' } }).checkOutDate,
    ).toBe('12.01.2027 11:00')
  })

  test('a left-early date after the departure is ignored', () => {
    expect(
      content({ stay: { ...STAY, leftEarlyOn: '2027-01-20' } }).checkOutDate,
    ).toBe('13.01.2027 11:00')
  })

  test('leaving early on the arrival day keeps the entry: departure that day at the same-day check-out time', () => {
    const value = content({ stay: { ...STAY, leftEarlyOn: '2027-01-10' } })
    expect(value.checkInDate).toBe('10.01.2027 15:00')
    expect(value.checkOutDate).toBe(`10.01.2027 ${SAME_DAY_CHECK_OUT_TIME}`)
  })

  test('a left-early date before the arrival is a data error, never a removal', () => {
    expect(issue({ stay: { ...STAY, leftEarlyOn: '2027-01-09' } })).toEqual({
      kind: 'invalid_dates',
      field: 'leftEarly',
    })
  })

  test.each([
    ['same day', '2027-01-10'],
    ['before arrival', '2027-01-09'],
  ])('rejects a booked departure %s as arrival', (_name, departureOn) => {
    expect(issue({ stay: { ...STAY, departureOn } }).kind).toBe('invalid_dates')
  })

  test('rejects an impossible calendar date', () => {
    expect(issue({ stay: { ...STAY, arrivalOn: '2027-02-30' } }).kind).toBe(
      'invalid_dates',
    )
  })

  test.each(['2027-02-30', 'nope'])(
    'rejects an impossible left-early date %j',
    (leftEarlyOn) => {
      expect(issue({ stay: { ...STAY, leftEarlyOn } }).kind).toBe(
        'invalid_dates',
      )
    },
  )

  test('rejects a bad time', () => {
    expect(issue({ stay: { ...STAY, checkInTime: '25:00' } }).kind).toBe(
      'invalid_dates',
    )
  })
})

describe('frozen snapshot after export', () => {
  const frozen: RowSnapshot = {
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-13',
    checkInTime: '15:00',
    checkOutTime: '11:00',
    room: 'A10',
    avgNightPrice: '120.00',
    overrides: null,
  }
  const exported = content()

  test('a changed default price, default times or room code change nothing', () => {
    expect(
      content({
        frozen,
        stay: { ...STAY, checkInTime: '14:00', checkOutTime: '10:00' },
        apartment: { ...A10, defaultNightPrice: '130.00', code: 'A-10' },
      }),
    ).toEqual(exported)
  })

  test("the stay's own price override still changes the price", () => {
    expect(
      content({ frozen, stay: { ...STAY, priceOverride: '95' } }).avgNightPrice,
    ).toBe('95.00')
  })

  test("the stay's own time override still changes the times", () => {
    const value = content({
      frozen,
      stay: { ...STAY, checkInTime: '12:00', checkInOverridden: true },
    })
    expect(value.checkInDate).toBe('10.01.2027 12:00')
  })

  test("a new day takes today's effective time for that side only; the other side stays frozen", () => {
    const value = content({
      frozen,
      stay: {
        ...STAY,
        departureOn: '2027-01-14',
        checkInTime: '14:00',
        checkOutTime: '10:00',
      },
    })
    expect(value.checkInDate).toBe('10.01.2027 15:00')
    expect(value.checkOutDate).toBe('14.01.2027 10:00')
  })

  test('the frozen times also stand in for times no longer set', () => {
    expect(
      content({ frozen, stay: { ...STAY, checkInTime: null } }).checkInDate,
    ).toBe('10.01.2027 15:00')
  })
})

describe('buildEstiRow', () => {
  test('returns the snapshot the flow stores with the row', () => {
    const result = buildEstiRow(
      input({ stay: { ...STAY, priceOverride: '95' } }),
    )
    expect(result.ok && result.value.snapshot).toEqual({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-13',
      checkInTime: '15:00',
      checkOutTime: '11:00',
      room: 'A10',
      avgNightPrice: '95.00',
      overrides: { price: true, checkInTime: false, checkOutTime: false },
    })
  })
})

describe('price and place', () => {
  test('the stay override wins over the apartment default', () => {
    expect(
      content({ stay: { ...STAY, priceOverride: '95.00' } }).avgNightPrice,
    ).toBe('95.00')
  })

  test.each([
    ['110.5', '110.50'],
    ['90', '90.00'],
    ['0', '0.00'],
  ])('writes price %s as %s', (given, written) => {
    expect(
      content({ apartment: { ...A11, defaultNightPrice: given } })
        .avgNightPrice,
    ).toBe(written)
  })

  test('a missing price is an issue', () => {
    expect(issue({ apartment: { ...A10, defaultNightPrice: null } }).kind).toBe(
      'price_missing',
    )
  })

  test.each(['-5', '12,50', 'abc', '1.234'])('rejects the price %s', (bad) => {
    expect(issue({ apartment: { ...A10, defaultNightPrice: bad } }).kind).toBe(
      'price_missing',
    )
  })

  test('a missing place uin is an issue', () => {
    expect(issue({ apartment: { ...A10, placeUin: null } }).kind).toBe(
      'place_uin_missing',
    )
  })

  test('an apartment without a floor leaves the column empty', () => {
    expect(content({ apartment: { ...A10, floor: null } }).floor).toBe('')
  })
})

describe('field checks', () => {
  test('rejects a draft guest without identity', () => {
    expect(issue({ guest: guest('g1', null) })).toEqual({
      kind: 'missing_field',
      field: 'identity',
    })
  })

  test('rejects names over 150 characters without echoing them', () => {
    const found = issue({
      guest: guest('g1', { ...BG_IDENTITY, lastName: 'Я'.repeat(151) }),
    })
    expect(found).toEqual({ kind: 'too_long', field: 'lastName' })
  })

  test('accepts a 150-character name', () => {
    expect(
      content({
        guest: guest('g1', { ...BG_IDENTITY, lastName: 'Я'.repeat(150) }),
      }).lastName,
    ).toHaveLength(150)
  })

  test('rejects a document number over 20 characters', () => {
    expect(
      issue({
        guest: guest('g1', { ...BG_IDENTITY, documentNumber: '1'.repeat(21) }),
      }),
    ).toEqual({
      kind: 'too_long',
      field: 'documentNumber',
    })
  })

  test.each(['', '   '])('rejects a blank first name %j', (firstName) => {
    expect(
      issue({ guest: guest('g1', { ...BG_IDENTITY, firstName }) }),
    ).toEqual({
      kind: 'missing_field',
      field: 'firstName',
    })
  })

  test('rejects a country that is not two capital letters', () => {
    expect(
      issue({ guest: guest('g1', { ...BG_IDENTITY, documentCountry: 'bgr' }) }),
    ).toEqual({
      kind: 'invalid_value',
      field: 'documentCountry',
    })
  })

  test('rejects a sex that is not M or F', () => {
    const odd = { ...BG_IDENTITY, sex: 'X' } as unknown as typeof BG_IDENTITY
    expect(issue({ guest: guest('g1', odd) })).toEqual({
      kind: 'invalid_value',
      field: 'sex',
    })
  })

  test.each(['sex', 'birthDate', 'citizenship'] as const)(
    'a missing %s is a missing field',
    (field) => {
      expect(
        issue({ guest: guest('g1', { ...BG_IDENTITY, [field]: undefined }) }),
      ).toEqual({ kind: 'missing_field', field })
    },
  )

  test.each(["=cmd|'/C calc'!A0", 'AB-12', 'ab12'])(
    'rejects the stored document number %j that check-in would refuse',
    (documentNumber) => {
      expect(
        issue({ guest: guest('g1', { ...BG_IDENTITY, documentNumber }) }),
      ).toEqual({ kind: 'invalid_value', field: 'documentNumber' })
    },
  )

  test('trims names and keeps emoji and quotes as they are', () => {
    const value = content({
      guest: guest('g1', {
        ...BG_IDENTITY,
        firstName: '  Ана "Ани" 😀 ',
        middleName: '',
      }),
    })
    expect(value.firstName).toBe('Ана "Ани" 😀')
    expect(value.middleName).toBe('')
  })

  test('rejects an impossible birth date', () => {
    expect(
      issue({
        guest: guest('g1', { ...BG_IDENTITY, birthDate: '1985-13-01' }),
      }),
    ).toEqual({
      kind: 'invalid_value',
      field: 'birthDate',
    })
  })
})

describe('removed and partial overrides after export', () => {
  const base: RowSnapshot = {
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-13',
    checkInTime: '12:00',
    checkOutTime: '11:00',
    room: 'A10',
    avgNightPrice: '95.00',
    overrides: { price: true, checkInTime: true, checkOutTime: false },
  }

  test("a removed price override gives today's default, not the exported override", () => {
    expect(content({ frozen: base }).avgNightPrice).toBe('120.00')
  })

  test("a removed time override gives today's default time", () => {
    expect(content({ frozen: base }).checkInDate).toBe('10.01.2027 15:00')
  })

  test('a frozen default is still kept when the setting changes', () => {
    const value = content({
      frozen: base,
      stay: { ...STAY, checkOutTime: '10:00' },
      apartment: { ...A10, defaultNightPrice: '130.00' },
    })
    expect(value.checkOutDate).toBe('13.01.2027 11:00')
  })

  test('with only the check-out overridden, a changed default check-in stays frozen', () => {
    const frozen: RowSnapshot = {
      ...base,
      checkInTime: '15:00',
      checkOutTime: '13:00',
      overrides: { price: false, checkInTime: false, checkOutTime: true },
    }
    const stay = {
      ...STAY,
      checkInTime: '14:00',
      checkOutTime: '13:00',
      checkOutOverridden: true,
    }
    expect(content({ frozen, stay }).checkInDate).toBe('10.01.2027 15:00')
  })

  test('a Beds24 date change that dropped the override never keeps the dropped time, even with unknown flags', () => {
    const value = content({
      frozen: { ...base, overrides: null },
      stay: { ...STAY, arrivalOn: '2027-01-11', departureOn: '2027-01-14' },
    })
    expect(value.checkInDate).toBe('11.01.2027 15:00')
  })

  test('unknown flags (stored rows) keep the frozen value: the default', () => {
    expect(
      content({ frozen: { ...base, overrides: null } }).avgNightPrice,
    ).toBe('95.00')
  })
})

describe('a guest added later, after the booking changed', () => {
  const late = (arrivalOn: string | null, departureOn: string | null = null) =>
    guest('g2', DE_IDENTITY, { arrivalOn, departureOn })

  test('own dates are clamped into a booking moved later', () => {
    const value = content({
      guest: late('2027-01-11'),
      stay: { ...STAY, arrivalOn: '2027-01-20', departureOn: '2027-01-23' },
    })
    expect(value.checkInDate).toBe('20.01.2027 15:00')
    expect(value.checkOutDate).toBe('23.01.2027 11:00')
  })

  test('an own departure after a shortened booking is clamped to it', () => {
    const value = content({
      guest: late(null, '2027-01-13'),
      stay: { ...STAY, departureOn: '2027-01-12' },
    })
    expect(value.checkOutDate).toBe('12.01.2027 11:00')
  })

  test('own dates that no longer overlap the stay are blocked, never exported outside it', () => {
    expect(
      issue({
        guest: late('2027-01-11'),
        stay: { ...STAY, arrivalOn: '2027-01-05', departureOn: '2027-01-08' },
      }),
    ).toEqual({ kind: 'invalid_dates', field: 'guestDates' })
  })
})

describe('the minor flag is worked out on the reported arrival day', () => {
  const turning18 = {
    firstName: 'Anna',
    lastName: 'Schmidt',
    birthDate: '2009-01-15',
    sex: 'F',
    citizenship: 'DE',
  } as const

  test('a guest without a document who is 18 on the new arrival day is blocked like any adult', () => {
    expect(
      issue({
        guest: guest('g9', turning18),
        stay: { ...STAY, arrivalOn: '2027-01-20', departureOn: '2027-01-23' },
      }),
    ).toEqual({ kind: 'missing_field', field: 'document' })
  })

  test('the same guest is still a minor on an earlier arrival', () => {
    expect(
      content({ guest: guest('g9', turning18) }).identityDocumentTypeCode,
    ).toBe('')
  })
})

describe('cells a spreadsheet could run block only that guest', () => {
  test.each([
    ['firstName', '-Ivan'],
    ['firstName', '=1+1'],
    ['lastName', '@SUM(A1)'],
    ['middleName', ' =1+1'],
    ['lastName', '\uFF1D1+1'],
  ] as const)('%s %j is an invalid value naming the field', (field, value) => {
    const found = issue({
      guest: guest('g1', { ...BG_IDENTITY, [field]: value }),
    })
    expect(found).toEqual({ kind: 'invalid_value', field })
    expect(JSON.stringify(found)).not.toContain(value.trim())
  })

  test('a negative floor is refused per row, not by the whole file', () => {
    expect(issue({ apartment: { ...A10, floor: -1 } })).toEqual({
      kind: 'invalid_value',
      field: 'floor',
    })
  })

  test('semicolons and quotes are not formulas: the CSV quotes them', () => {
    expect(
      content({ guest: guest('g1', { ...BG_IDENTITY, lastName: 'Ив;ан"ов' }) })
        .lastName,
    ).toBe('Ив;ан"ов')
  })
})

describe('buildDelContent', () => {
  const snapshot: RowSnapshot = {
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-13',
    checkInTime: '15:00',
    checkOutTime: '11:00',
    room: 'A10',
    avgNightPrice: '120.00',
    overrides: null,
  }

  test('is the reported snapshot with the given place uin and the guest as they are now', () => {
    const result = buildDelContent({
      guest: guest('g1'),
      snapshot,
      placeUin: 'P-OLD',
      floor: 3,
    })
    expect(result.ok && result.value).toEqual({
      ...content(),
      placeUin: 'P-OLD',
    })
  })

  test('ignores the stay entirely: a cancelled stay with new dates gives the same DEL', () => {
    const del = buildDelContent({
      guest: guest('g1'),
      snapshot,
      placeUin: 'P',
      floor: 3,
    })
    expect(del.ok && del.value.checkInDate).toBe('10.01.2027 15:00')
  })

  test('an identity that cannot be written blocks the DEL with the field named', () => {
    const del = buildDelContent({
      guest: guest('g1', { ...BG_IDENTITY, egn: undefined }),
      snapshot,
      placeUin: 'P',
      floor: 3,
    })
    expect(del).toEqual({
      ok: false,
      error: { kind: 'missing_field', field: 'egn' },
    })
  })
})
