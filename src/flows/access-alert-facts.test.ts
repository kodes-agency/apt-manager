import { describe, expect, test } from 'vitest'
import {
  chatAlertInput,
  dailyAccessAlertInput,
  linkWriteAlertInput,
  reconcileAlertInput,
} from './access-alert-facts'
import type { DailyAccessChecksResult } from './daily-access-checks'
import { SOURCE_KINDS } from '#/modules/alerts'
import type { ReconcileAccessResult } from './reconcile-access'
import type { WriteBackResult } from './write-back-links'

const KEYPAD = 'A1B2C3D4E5F6'
const NO_CALLS = {
  planned: 0,
  transitions: 0,
  creates: 0,
  createFailures: 0,
  deletes: 0,
  deleteFailures: 0,
  conflicts: 0,
}

function reconcileResult(
  overrides: Partial<ReconcileAccessResult> = {},
): ReconcileAccessResult {
  return {
    signals: [],
    codeChanges: [],
    providerError: null,
    providerErrorDeviceId: null,
    offlineDevices: [],
    refusedForeignNames: 0,
    keyListRead: true,
    switchBotCalled: true,
    diffConflict: false,
    counts: { ...NO_CALLS, creates: 1 },
    answeredDeviceIds: [KEYPAD],
    switchbotCalls: { day: '2027-01-09', calls: 10 },
    switchbotCallLimit: 10_000,
    ...overrides,
  }
}

function dailyResult(
  overrides: Partial<DailyAccessChecksResult> = {},
): DailyAccessChecksResult {
  return {
    signals: [],
    keypadChecked: true,
    cleanup: { deletes: 0, failures: 0 },
    batteries: [{ deviceId: KEYPAD, level: 80 }],
    lowBatteries: [],
    providerError: null,
    switchBotCalled: true,
    ...overrides,
  }
}

describe('reconcileAlertInput', () => {
  test('a clean run judges every reconcile kind; device_offline only for the devices that answered', () => {
    const input = reconcileAlertInput(reconcileResult())

    expect(input).toEqual({
      facts: [],
      uncheckedKinds: ['device_offline'],
      answeredDeviceIds: [KEYPAD],
    })
  })

  test('stored SwitchBot calls at half the daily limit: a switchbot_calls_high fact for that UTC day (A7)', () => {
    const input = reconcileAlertInput(
      reconcileResult({ switchbotCalls: { day: '2027-01-09', calls: 5_000 } }),
    )

    expect(input.facts).toContainEqual({
      kind: 'switchbot_calls_high',
      day: '2027-01-09',
      callsToday: 5_000,
      dailyLimit: 10_000,
    })
  })

  test('below half: no fact, so an open alert of an earlier day resolves by absence', () => {
    const input = reconcileAlertInput(
      reconcileResult({ switchbotCalls: { day: '2027-01-10', calls: 4_999 } }),
    )

    expect(input.facts).toEqual([])
    expect(input.uncheckedKinds).not.toContain('switchbot_calls_high')
  })

  test('calls not stored this run: switchbot_calls_high is left as it is', () => {
    const input = reconcileAlertInput(
      reconcileResult({ switchbotCalls: null, switchbotCallLimit: null }),
    )

    expect(input.uncheckedKinds).toContain('switchbot_calls_high')
  })

  test('one device answering never clears device_offline for the others (A4)', () => {
    const input = reconcileAlertInput(
      reconcileResult({ answeredDeviceIds: ['B1C2D3E4F5A6'] }),
    )

    // The kind as a whole is never resolved by absence; raiseAlertsFrom resolves only the answered device's keys.
    expect(input.uncheckedKinds).toContain('device_offline')
    expect(input.answeredDeviceIds).toEqual(['B1C2D3E4F5A6'])
  })

  test('passes the access signals through unchanged', () => {
    const signal = { kind: 'stay_unassigned', stayId: 'stay-1' } as const

    const input = reconcileAlertInput(reconcileResult({ signals: [signal] }))

    expect(input.facts).toEqual([signal])
  })

  test('a changed PIN becomes code_changed for its stay, urgent inside the protection window', () => {
    const input = reconcileAlertInput(
      reconcileResult({
        codeChanges: [
          { stayId: 'stay-1', replacedGrantId: 'g-1', urgent: true },
          { stayId: 'stay-2', replacedGrantId: 'g-2', urgent: false },
        ],
      }),
    )

    expect(input.facts).toEqual([
      { kind: 'code_changed', stayId: 'stay-1', withinProtectionWindow: true },
      { kind: 'code_changed', stayId: 'stay-2', withinProtectionWindow: false },
    ])
  })

  test.each([
    ['hub_offline', 'hub'],
    ['device_offline', 'keypad'],
  ] as const)(
    '%s on a call becomes device_offline (%s) for that keypad',
    (providerError, device) => {
      const input = reconcileAlertInput(
        reconcileResult({
          providerError,
          providerErrorDeviceId: KEYPAD,
          offlineDevices: [{ deviceId: KEYPAD, kind: providerError }],
        }),
      )

      expect(input.facts).toEqual([
        { kind: 'device_offline', deviceId: KEYPAD, device },
      ])
      expect(input.uncheckedKinds).toContain('device_offline')
    },
  )

  test('every offline keypad of the run becomes its own device_offline fact', () => {
    const input = reconcileAlertInput(
      reconcileResult({
        providerError: 'hub_offline',
        providerErrorDeviceId: KEYPAD,
        offlineDevices: [
          { deviceId: KEYPAD, kind: 'hub_offline' },
          { deviceId: 'F6E5D4C3B2A1', kind: 'device_offline' },
        ],
      }),
    )

    expect(input.facts).toEqual([
      { kind: 'device_offline', deviceId: KEYPAD, device: 'hub' },
      { kind: 'device_offline', deviceId: 'F6E5D4C3B2A1', device: 'keypad' },
    ])
  })

  test('other provider errors, or a failed key list (no device), raise no device alert', () => {
    const unauthorized = reconcileAlertInput(
      reconcileResult({
        providerError: 'unauthorized',
        providerErrorDeviceId: KEYPAD,
      }),
    )
    const listFailed = reconcileAlertInput(
      reconcileResult({
        providerError: 'hub_offline',
        providerErrorDeviceId: null,
        keyListRead: false,
        counts: NO_CALLS,
      }),
    )

    expect(unauthorized.facts).toEqual([])
    expect(listFailed.facts).toEqual([])
  })

  test('no key list: key-list kinds stay open; no calls: device_offline stays open', () => {
    const input = reconcileAlertInput(
      reconcileResult({ keyListRead: false, counts: NO_CALLS }),
    )

    expect([...input.uncheckedKinds].sort()).toEqual([
      'code_unconfirmed',
      'device_missing',
      'device_offline',
    ])
  })

  test('no device answered: no device_offline alert can be resolved', () => {
    const input = reconcileAlertInput(
      reconcileResult({ answeredDeviceIds: [], counts: NO_CALLS }),
    )

    expect(input.uncheckedKinds).toEqual(['device_offline'])
    expect(input.answeredDeviceIds).toEqual([])
  })

  test('a diff conflict leaves every reconcile kind open', () => {
    const input = reconcileAlertInput(reconcileResult({ diffConflict: true }))

    expect(input.uncheckedKinds).toEqual(SOURCE_KINDS.reconcile_access)
  })
})

describe('dailyAccessAlertInput', () => {
  test('nearly full keypads and low batteries become facts; both kinds judged', () => {
    const full = {
      kind: 'keypad_nearly_full',
      deviceId: KEYPAD,
      codeCount: 90,
      codeLimit: 100,
    } as const

    const input = dailyAccessAlertInput(
      dailyResult({
        signals: [full],
        lowBatteries: [{ deviceId: KEYPAD, level: 10 }],
      }),
    )

    expect(input).toEqual({
      facts: [full, { kind: 'battery_low', deviceId: KEYPAD }],
      uncheckedKinds: [],
    })
  })

  test('keypad not checked: keypad_nearly_full stays open', () => {
    const input = dailyAccessAlertInput(dailyResult({ keypadChecked: false }))

    expect(input.uncheckedKinds).toEqual(['keypad_nearly_full'])
  })

  test('no battery read, or a provider error: battery_low stays open', () => {
    const none = dailyAccessAlertInput(dailyResult({ batteries: [] }))
    const failed = dailyAccessAlertInput(
      dailyResult({ providerError: 'hub_offline' }),
    )

    expect(none.uncheckedKinds).toEqual(['battery_low'])
    expect(failed.uncheckedKinds).toEqual(['battery_low'])
  })
})

describe('linkWriteAlertInput', () => {
  const STAY = '019b0000-0000-7000-8000-0000000000s1'
  const failure = {
    stayId: '019b0000-0000-7000-8000-0000000000f1',
    linkId: '019b0000-0000-7000-8000-0000000000l1',
    arrivalOn: '2027-01-10',
    checkInAt: null,
    writeAttempts: 3,
  }
  function writeResult(
    overrides: Partial<WriteBackResult> = {},
  ): WriteBackResult {
    return {
      counts: {
        pending: 1,
        written: 0,
        failed: 1,
        skippedLocked: 0,
        notEligible: 0,
      },
      failures: [failure],
      unjudgedStayIds: [],
      listFull: false,
      ...overrides,
    }
  }

  test('the failures are the facts; every link was judged', () => {
    expect(linkWriteAlertInput(writeResult())).toEqual({
      facts: [failure],
      uncheckedKinds: [],
      uncheckedKeys: [],
    })
  })

  test('a stay the run could not judge (locked, gone) keeps its link_not_written alert (A3)', () => {
    const input = linkWriteAlertInput(writeResult({ unjudgedStayIds: [STAY] }))

    expect(input.uncheckedKeys).toEqual([`link_not_written:${STAY}`])
    expect(input.uncheckedKinds).toEqual([])
  })

  test('a full list may have left links unread: no link_not_written alert is resolved', () => {
    const input = linkWriteAlertInput(writeResult({ listFull: true }))

    expect(input.uncheckedKinds).toEqual(['link_not_written'])
  })
})

describe('chatAlertInput (A6)', () => {
  test('each given-up stay is a code_chat_failed fact; unjudged stays keep their alert', () => {
    const input = chatAlertInput({
      sent: 0,
      failures: [],
      gaveUp: ['stay-1'],
      unjudgedStayIds: ['stay-2'],
      allStaysJudged: true,
    })

    expect(input).toEqual({
      facts: [{ kind: 'code_chat_failed', stayId: 'stay-1' }],
      uncheckedKinds: [],
      uncheckedKeys: ['code_chat_failed:stay-2'],
    })
  })

  test('a run narrowed to some stays judges no other stay', () => {
    const input = chatAlertInput({
      sent: 1,
      failures: [],
      gaveUp: [],
      unjudgedStayIds: [],
      allStaysJudged: false,
    })

    expect(input.uncheckedKinds).toEqual(['code_chat_failed'])
  })
})
