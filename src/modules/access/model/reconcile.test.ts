import { describe, expect, test } from 'vitest'
import {
  SETTINGS,
  STAY_END,
  STAY_START,
  at,
  makeGrant,
} from './test-fixtures.test-support'
import {
  DELETE_BACKOFF_MINUTES,
  RESEND_AFTER_MINUTES,
  VERIFY_AFTER_DELETE_MINUTES,
  needsKeyList,
  reconcileWithKeypads,
} from './reconcile'
import type { ProviderCode } from '../provider'
import type { Grant } from './types'

const NOW = at('2027-01-08T13:05:00Z')
const MIN = 60_000
const rules = {
  protectHours: SETTINGS.protectHours,
  deleteAttempts: SETTINGS.deleteAttempts,
}

const listed = (over: Partial<ProviderCode> = {}): ProviderCode => ({
  id: '17',
  name: 'aptm-d-k7qx-1',
  status: 'normal',
  pin: '480215',
  ...over,
})

function run(
  grants: readonly Grant[],
  codes: readonly ProviderCode[] = [],
  now = NOW,
) {
  return reconcileWithKeypads({
    grants,
    codes: new Map([['dev-a10', codes]]),
    rules,
    now,
  })
}

describe('needsKeyList', () => {
  test('only when some grant is planned, creating, confirmed, revoking or revoke-unverified', () => {
    expect(
      needsKeyList([
        makeGrant({ status: 'revoked' }),
        makeGrant({ status: 'expired' }),
      ]),
    ).toBe(false)
    expect(needsKeyList([makeGrant({ status: 'revoke_unverified' })])).toBe(
      true,
    )
    expect(needsKeyList([])).toBe(false)
  })
})

describe('creating codes', () => {
  test('a missing code is created with its name, PIN and window', () => {
    expect(run([makeGrant()]).actions).toEqual([
      {
        kind: 'create_code',
        grantId: 'grant-1',
        deviceId: 'dev-a10',
        code: {
          name: 'aptm-d-k7qx-1',
          pin: '480215',
          startsAt: STAY_START,
          endsAt: STAY_END,
        },
      },
    ])
  })

  test('a create after the start time starts at the next full minute', () => {
    const now = at('2027-01-10T14:20:31Z')
    expect(run([makeGrant()], [], now).actions[0]).toMatchObject({
      code: { startsAt: at('2027-01-10T14:21:00Z'), endsAt: STAY_END },
    })
  })

  test.each([
    ['planned', makeGrant()],
    [
      'retrying',
      makeGrant({
        status: 'creating',
        attempts: 1,
        lastAttemptAt: at('2027-01-12T08:00:00Z'),
      }),
    ],
  ])(
    'a %s grant whose start would round up to its end is not sent with an empty window; the next run ends it',
    (_name, grant) => {
      expect(run([grant], [], at('2027-01-12T08:59:30Z')).actions).toEqual([])
      expect(run([grant], [], STAY_END).actions).toEqual([
        {
          kind: 'transition',
          grantId: 'grant-1',
          event: { type: 'ended', at: STAY_END },
        },
      ])
    },
  )

  test('a late-appearing code is adopted, not created again', () => {
    expect(run([makeGrant()], [listed()]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'seen', at: NOW, providerKeyId: '17' },
      },
    ])
  })

  test('a present code is confirmed', () => {
    const creating = makeGrant({
      status: 'creating',
      attempts: 1,
      lastAttemptAt: NOW,
    })
    expect(run([creating], [listed()]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'seen', at: NOW, providerKeyId: '17' },
      },
    ])
  })

  test('a listed code whose decrypted PIN differs is not confirmed and is signalled as unconfirmed', () => {
    const creating = makeGrant({
      status: 'creating',
      attempts: 1,
      lastAttemptAt: NOW,
    })
    const result = run([creating], [listed({ pin: '000111' })])
    expect(result.actions).toEqual([])
    expect(result.signals).toEqual([
      {
        kind: 'code_unconfirmed',
        stayId: 'stay-1',
        accessPointId: 'ap-a10-door',
      },
    ])
  })

  test('a listed code whose PIN could not be decrypted is confirmed by name', () => {
    const creating = makeGrant({
      status: 'creating',
      attempts: 1,
      lastAttemptAt: NOW,
    })
    expect(run([creating], [listed({ pin: null })]).actions[0]).toMatchObject({
      event: { type: 'seen' },
    })
  })

  test('not seen after 10 minutes: resend; before that: wait', () => {
    expect(RESEND_AFTER_MINUTES).toBe(10)
    const sent = new Date(NOW.getTime() - 9 * MIN)
    expect(
      run([makeGrant({ status: 'creating', attempts: 1, lastAttemptAt: sent })])
        .actions,
    ).toEqual([])
    const older = new Date(NOW.getTime() - 10 * MIN)
    expect(
      run([
        makeGrant({ status: 'creating', attempts: 1, lastAttemptAt: older }),
      ]).actions,
    ).toEqual([
      expect.objectContaining({ kind: 'create_code', grantId: 'grant-1' }),
    ])
  })

  test('after 5 attempts: failed (urgent alert comes from the diff signal)', () => {
    const older = new Date(NOW.getTime() - 10 * MIN)
    const grant = makeGrant({
      status: 'creating',
      attempts: 5,
      lastAttemptAt: older,
    })
    expect(run([grant]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'gave_up', at: NOW },
      },
    ])
  })

  test('a failed grant whose code shows up late is adopted', () => {
    expect(
      run([makeGrant({ status: 'failed', attempts: 5 })], [listed()])
        .actions[0],
    ).toMatchObject({
      event: { type: 'seen' },
    })
  })

  test('…but not when the stay already has another live grant for that door', () => {
    const failed = makeGrant({ status: 'failed', attempts: 5 })
    const other = makeGrant({
      id: 'g2',
      status: 'creating',
      providerKeyName: 'aptm-d-k7qx-2',
      lastAttemptAt: NOW,
    })
    expect(run([failed, other], [listed()]).actions).toEqual([])
  })
})

describe('confirmed codes', () => {
  const grant = makeGrant({
    status: 'confirmed',
    attempts: 1,
    providerKeyId: '17',
  })

  test('still listed: nothing to do', () => {
    expect(run([grant], [listed()]).actions).toEqual([])
  })

  test('missing before its end: back to creating', () => {
    expect(run([grant]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'missing', at: NOW },
      },
    ])
  })

  test('at its end: expired', () => {
    expect(
      run([grant], [listed({ status: 'expired' })], STAY_END).actions,
    ).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'ended', at: STAY_END },
      },
    ])
  })
})

describe('revoking codes', () => {
  const revoking = (over: Partial<Grant> = {}) =>
    makeGrant({
      status: 'revoking',
      attempts: 1,
      providerKeyId: '17',
      revokeReason: 'cancelled',
      ...over,
    })

  test('absent from the key list: revoked', () => {
    expect(run([revoking()]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'gone', at: NOW },
      },
    ])
  })

  // createKey is asynchronous: a code sent a moment ago may land after we call it gone, and then nobody deletes it.
  test('absent, but created less than the resend wait ago and never seen: wait one more look', () => {
    const justSent = revoking({
      providerKeyId: null,
      lastAttemptAt: new Date(NOW.getTime() - 2 * MIN),
    })
    expect(run([justSent]).actions).toEqual([])
    const later = new Date(NOW.getTime() + RESEND_AFTER_MINUTES * MIN)
    expect(run([justSent], [], later).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'gone', at: later },
      },
    ])
  })

  test('listed as expired after its end: revoked', () => {
    expect(
      run([revoking()], [listed({ status: 'expired' })], STAY_END).actions[0],
    ).toMatchObject({
      event: { type: 'gone' },
    })
  })

  test('still listed: delete by the listed id', () => {
    expect(run([revoking()], [listed()]).actions).toEqual([
      {
        kind: 'delete_code',
        grantId: 'grant-1',
        deviceId: 'dev-a10',
        providerCodeId: '17',
      },
    ])
  })

  test('deletes back off: next run, then 1 h, then 6 h', () => {
    expect(DELETE_BACKOFF_MINUTES).toEqual([0, 60, 360])
    const at59 = revoking({
      deleteAttempts: 1,
      lastAttemptAt: new Date(NOW.getTime() - 59 * MIN),
    })
    expect(run([at59], [listed()]).actions).toEqual([])
    const at60 = revoking({
      deleteAttempts: 1,
      lastAttemptAt: new Date(NOW.getTime() - 60 * MIN),
    })
    expect(run([at60], [listed()]).actions[0]).toMatchObject({
      kind: 'delete_code',
    })
    const at359 = revoking({
      deleteAttempts: 2,
      lastAttemptAt: new Date(NOW.getTime() - 359 * MIN),
    })
    expect(run([at359], [listed()]).actions).toEqual([])
  })

  test('at most access.delete_attempts deletes, then revoke unverified', () => {
    const soon = revoking({
      deleteAttempts: 3,
      lastAttemptAt: new Date(
        NOW.getTime() - (VERIFY_AFTER_DELETE_MINUTES - 1) * MIN,
      ),
    })
    expect(run([soon], [listed()]).actions).toEqual([])
    const later = revoking({
      deleteAttempts: 3,
      lastAttemptAt: new Date(
        NOW.getTime() - VERIFY_AFTER_DELETE_MINUTES * MIN,
      ),
    })
    expect(run([later], [listed()]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'delete_unverified', at: NOW },
      },
    ])
  })

  test('revoke unverified: no more API deletes; revoked once absent', () => {
    const unverified = revoking({
      status: 'revoke_unverified',
      deleteAttempts: 3,
    })
    expect(run([unverified], [listed()]).actions).toEqual([])
    expect(run([unverified]).actions[0]).toMatchObject({
      event: { type: 'gone' },
    })
  })
})

describe('two keypad codes with one grant name (a create that landed twice)', () => {
  const second = listed({ id: '18' })

  test('a confirmed grant keeps its own key id; the copy is deleted', () => {
    const confirmed = makeGrant({
      status: 'confirmed',
      attempts: 1,
      providerKeyId: '18',
    })
    expect(run([confirmed], [listed(), second]).actions).toEqual([
      {
        kind: 'delete_duplicate',
        grantId: 'grant-1',
        deviceId: 'dev-a10',
        providerCodeId: '17',
      },
    ])
  })

  test('a creating grant adopts the first and deletes the copy', () => {
    const creating = makeGrant({
      status: 'creating',
      attempts: 2,
      lastAttemptAt: NOW,
    })
    expect(run([creating], [listed(), second]).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'seen', at: NOW, providerKeyId: '17' },
      },
      {
        kind: 'delete_duplicate',
        grantId: 'grant-1',
        deviceId: 'dev-a10',
        providerCodeId: '18',
      },
    ])
  })

  test('a revoking grant deletes its code and the copy', () => {
    const revoking = makeGrant({
      status: 'revoking',
      attempts: 1,
      providerKeyId: '17',
      revokeReason: 'cancelled',
    })
    expect(run([revoking], [listed(), second]).actions).toEqual([
      {
        kind: 'delete_code',
        grantId: 'grant-1',
        deviceId: 'dev-a10',
        providerCodeId: '17',
      },
      {
        kind: 'delete_duplicate',
        grantId: 'grant-1',
        deviceId: 'dev-a10',
        providerCodeId: '18',
      },
    ])
  })
})

describe('a copy that keeps coming back gets the revoke back-off and cap', () => {
  const second = listed({ id: '18' })
  const confirmed = makeGrant({
    status: 'confirmed',
    attempts: 1,
    providerKeyId: '17',
  })
  const deleteCopy = {
    kind: 'delete_duplicate',
    grantId: 'grant-1',
    deviceId: 'dev-a10',
    providerCodeId: '18',
  }

  function withCopyDeletes(attempts: number, minutesAgo: number) {
    return reconcileWithKeypads({
      grants: [confirmed],
      codes: new Map([['dev-a10', [listed(), second]]]),
      rules,
      now: NOW,
      copyDeletes: new Map([
        [
          'grant-1',
          { attempts, lastAt: new Date(NOW.getTime() - minutesAgo * MIN) },
        ],
      ]),
    })
  }

  test('the grant with a copy is reported, so its delete count is kept', () => {
    expect(run([confirmed], [listed(), second]).grantsWithCopies).toEqual([
      'grant-1',
    ])
    expect(run([confirmed], [listed()]).grantsWithCopies).toEqual([])
  })

  test('after a delete, the next waits the same back-off as a revoking code', () => {
    const wait = DELETE_BACKOFF_MINUTES[1] ?? 0
    expect(withCopyDeletes(1, wait - 1).actions).toEqual([])
    expect(withCopyDeletes(1, wait).actions).toEqual([deleteCopy])
  })

  test('after the last allowed delete, no more deletes: a revoke_unverified signal once the verify wait is over', () => {
    const cap = SETTINGS.deleteAttempts
    expect(withCopyDeletes(cap, VERIFY_AFTER_DELETE_MINUTES - 1)).toEqual({
      actions: [],
      signals: [],
      grantsWithCopies: ['grant-1'],
    })
    expect(withCopyDeletes(cap, VERIFY_AFTER_DELETE_MINUTES)).toEqual({
      actions: [],
      signals: [
        {
          kind: 'revoke_unverified',
          grantId: 'grant-1',
          stayId: 'stay-1',
          overlapsAnotherStay: false,
        },
      ],
      grantsWithCopies: ['grant-1'],
    })
  })
})

describe('what is never touched', () => {
  test("codes without this environment's prefix and codes of finished grants get no action", () => {
    const owner = listed({ id: '90', name: 'Cleaner', pin: null })
    const spike = listed({ id: '91', name: 'spike-test-1', pin: null })
    const prod = listed({ id: '92', name: 'aptm-p-k7qx-1', pin: null })
    const done = makeGrant({ status: 'revoked', attempts: 1 })
    expect(run([done], [owner, spike, prod]).actions).toEqual([])
  })

  test('a keypad missing from the list: no actions for its grants, one signal', () => {
    const result = reconcileWithKeypads({
      grants: [
        makeGrant(),
        makeGrant({ id: 'g2', providerKeyName: 'aptm-d-k7qx-2' }),
      ],
      codes: new Map(),
      rules,
      now: NOW,
    })
    expect(result).toEqual({
      actions: [],
      signals: [{ kind: 'device_missing', deviceId: 'dev-a10' }],
      grantsWithCopies: [],
    })
  })
})
