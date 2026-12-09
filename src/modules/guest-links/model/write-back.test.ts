import { describe, expect, test } from 'vitest'
import { aLink, aStay, now } from './fixtures.test-util'
import { LINK_WRITE_ERROR_KINDS } from './code-lists'
import {
  linkFailureSignal,
  MAX_WRITE_TRIES,
  recordWriteFailure,
  recordWriteSuccess,
  writeEligibility,
  writeAfterLookUp,
  writeErrorKindOf,
} from './write-back'

const base = Object.freeze({
  stay: aStay(),
  link: aLink(),
  cutoverOn: '2027-01-01',
  infoItemId: null,
  now: now(),
})

describe('writeEligibility', () => {
  test('eligible: confirmed stay, arrival after cut-over, link unwritten', () => {
    expect(writeEligibility(base)).toEqual({
      eligible: true,
      write: { kind: 'look_up_first' },
    })
  })

  test('arrival exactly on the cut-over day is eligible', () => {
    expect(writeEligibility({ ...base, cutoverOn: '2027-01-08' })).toEqual({
      eligible: true,
      write: { kind: 'look_up_first' },
    })
  })

  test('with a stored info item id the write updates that item', () => {
    expect(writeEligibility({ ...base, infoItemId: 555 })).toEqual({
      eligible: true,
      write: { kind: 'update', infoItemId: 555 },
    })
  })

  test('arrival before the cut-over day is not', () => {
    expect(writeEligibility({ ...base, cutoverOn: '2027-01-09' })).toEqual({
      eligible: false,
      reason: 'before_cutover',
    })
  })

  test.each([null, ''])('no cut-over date (%j) writes nothing', (cutoverOn) => {
    expect(writeEligibility({ ...base, cutoverOn })).toEqual({
      eligible: false,
      reason: 'cutover_not_set',
    })
  })

  test.each(['08/01/2027', '2027-02-30', ' 2027-01-01'])(
    'a cut-over %j that is not a calendar day writes nothing',
    (cutoverOn) => {
      expect(writeEligibility({ ...base, cutoverOn })).toEqual({
        eligible: false,
        reason: 'cutover_invalid',
      })
    },
  )

  test.each(['pending', 'cancelled'] as const)(
    '%s stay is not eligible',
    (status) => {
      expect(writeEligibility({ ...base, stay: aStay({ status }) })).toEqual({
        eligible: false,
        reason: 'stay_not_confirmed',
      })
    },
  )

  test('already written with this link is not eligible', () => {
    const link = aLink({ writtenAt: now() })
    expect(writeEligibility({ ...base, link })).toEqual({
      eligible: false,
      reason: 'already_written',
    })
  })

  test('a new link after a replace is eligible even if the old one was written', () => {
    const link = aLink({ id: 'link-2', writtenAt: null })
    expect(writeEligibility({ ...base, link }).eligible).toBe(true)
  })

  test('revoked, held and expired links are not written', () => {
    const revoked = aLink({ revokedAt: now(), revokeReason: 'cancelled' })
    const held = aLink({ revokeHeld: true })
    const expired = aLink({ expiresAt: new Date(now().getTime() - 1) })
    for (const link of [revoked, held, expired]) {
      expect(writeEligibility({ ...base, link })).toEqual({
        eligible: false,
        reason: 'link_not_active',
      })
    }
  })

  test('keeps retrying after three failures', () => {
    const link = aLink({ writeAttempts: 7 })
    expect(writeEligibility({ ...base, link }).eligible).toBe(true)
  })
})

describe('recordWriteFailure', () => {
  test('counts the try and keeps only the error kind (D12)', () => {
    expect(recordWriteFailure(aLink({ writeAttempts: 1 }), 'network')).toEqual({
      writeAttempts: 2,
      lastWriteError: 'network',
    })
  })
})

describe('writeErrorKindOf', () => {
  test.each([
    ['network', 'network'],
    ['unauthorized', 'unauthorized'],
    ['rate_limited', 'rate_limited'],
    ['rejected', 'rejected'],
    ['invalid_response', 'unknown'],
    ['unknown', 'unknown'],
  ] as const)('a %s source error is stored as %s', (source, kind) => {
    expect(writeErrorKindOf(source)).toBe(kind)
  })

  test('every result is one of the fixed kinds, never vendor text', () => {
    for (const source of [
      'network',
      'unauthorized',
      'rate_limited',
      'rejected',
      'invalid_response',
      'unknown',
    ] as const) {
      expect(LINK_WRITE_ERROR_KINDS).toContain(writeErrorKindOf(source))
    }
  })
})

describe('recordWriteSuccess', () => {
  test('marks written, clears the error, keeps the attempt count for the record', () => {
    expect(recordWriteSuccess(now())).toEqual({
      writtenAt: now(),
      lastWriteError: null,
      clearStoredUrl: true,
    })
  })
})

describe('linkFailureSignal', () => {
  const failing = (overrides: Parameters<typeof aLink>[0] = {}) =>
    aLink({ writeAttempts: MAX_WRITE_TRIES, ...overrides })
  const signal = (
    link = failing(),
    stay = aStay(),
    cutoverOn: string | null = '2027-01-01',
  ) =>
    linkFailureSignal({ stay, link, cutoverOn, infoItemId: null, now: now() })

  test('no signal below the limit', () => {
    expect(signal(failing({ writeAttempts: MAX_WRITE_TRIES - 1 }))).toBeNull()
  })

  test('at the limit: facts only, no severity (alerts decides, D4)', () => {
    expect(signal()).toEqual({
      stayId: 'stay-1',
      linkId: 'link-1',
      arrivalOn: '2027-01-08',
      checkInAt: null,
      writeAttempts: MAX_WRITE_TRIES,
    })
  })

  test('passes the effective check-in time on when there is one', () => {
    const checkInAt = new Date('2027-01-08T13:00:00Z')
    expect(signal(failing(), aStay({ checkInAt }))?.checkInAt).toEqual(
      checkInAt,
    )
  })

  test('a missing check-in time is passed on as null, never replaced by a later instant (M1)', () => {
    const result = signal(failing({ writeAttempts: 5 }))
    expect(result).not.toHaveProperty('severity')
    expect(result?.checkInAt).toBeNull()
    expect(result?.arrivalOn).toBe('2027-01-08')
  })

  test('no signal once the link is written', () => {
    expect(signal(failing({ writeAttempts: 4, writtenAt: now() }))).toBeNull()
  })

  test.each(['pending', 'cancelled'] as const)(
    'no signal for a %s stay (M2)',
    (status) => {
      expect(signal(failing(), aStay({ status }))).toBeNull()
    },
  )

  test('no signal for a revoked link of a cancelled stay (M2)', () => {
    const link = failing({ revokedAt: now(), revokeReason: 'cancelled' })
    expect(signal(link, aStay({ status: 'cancelled' }))).toBeNull()
  })

  test('no signal for an expired link', () => {
    expect(
      signal(failing({ expiresAt: new Date(now().getTime() - 1) })),
    ).toBeNull()
  })

  test('no signal for a held link', () => {
    expect(signal(failing({ revokeHeld: true }))).toBeNull()
  })

  test('no signal before the cut-over or while it is not set', () => {
    expect(signal(failing(), aStay(), '2027-01-09')).toBeNull()
    expect(signal(failing(), aStay(), null)).toBeNull()
  })
})

describe('writeAfterLookUp (M1: never a second GUESTLINK item)', () => {
  test('the booking already has a GUESTLINK item: update it', () => {
    expect(writeAfterLookUp({ id: 55, text: 'https://x.test/s/old' })).toEqual({
      kind: 'update',
      infoItemId: 55,
    })
  })

  test('the booking has none: only then create one', () => {
    expect(writeAfterLookUp(null)).toEqual({ kind: 'create' })
  })
})
