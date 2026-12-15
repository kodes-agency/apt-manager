import { describe, expect, test } from 'vitest'
import { stayAdminStatus } from './stay-admin-status'
import type { StayStatusFacts } from './stay-admin-status'

const BASE: StayStatusFacts = {
  status: 'confirmed',
  hasApartment: true,
  noShow: false,
  checkInStatus: 'not_started',
  bookedGuests: 2,
  confirmedGuests: 0,
  link: null,
  grants: [],
  registrations: [],
  openAlerts: [],
  openProblemReports: 0,
  correctionsInCsv: false,
  departed: false,
  purged: false,
}

const facts = (over: Partial<StayStatusFacts>): StayStatusFacts => ({
  ...BASE,
  ...over,
})

const LINK = {
  state: 'active',
  written: false,
  opened: false,
} as const

describe('link status', () => {
  test.each([
    [null, 'not_created'],
    [LINK, 'created'],
    [{ ...LINK, written: true }, 'written'],
    [{ ...LINK, written: true, opened: true }, 'opened'],
    [{ ...LINK, opened: true }, 'opened'],
    [{ ...LINK, state: 'held' as const }, 'held'],
    [{ ...LINK, state: 'expired' as const, opened: true }, 'expired'],
    [{ ...LINK, state: 'revoked_cancelled' as const }, 'revoked'],
  ])('%o is %s', (link, expected) => {
    expect(stayAdminStatus(facts({ link })).link.value).toBe(expected)
  })
})

describe('check-in status', () => {
  test('not started, released and complete follow the check-in row', () => {
    expect(stayAdminStatus(facts({})).checkIn.value).toBe('not_started')
    expect(
      stayAdminStatus(facts({ checkInStatus: 'released' })).checkIn.value,
    ).toBe('released')
    expect(
      stayAdminStatus(facts({ checkInStatus: 'completed', confirmedGuests: 2 }))
        .checkIn.value,
    ).toBe('complete')
  })

  test('a complete check-in with fewer confirmed guests than booked shows guests missing', () => {
    const status = stayAdminStatus(
      facts({ checkInStatus: 'completed', confirmedGuests: 1 }),
    )
    expect(status.checkIn.value).toBe('guests_missing')
    expect(status.attention).toContain('guests_missing')
  })
})

describe('a cancelled stay', () => {
  test('shows the neutral cancelled check-in, never guests missing', () => {
    const status = stayAdminStatus(
      facts({
        status: 'cancelled',
        checkInStatus: 'completed',
        confirmedGuests: 1,
      }),
    )
    expect(status.checkIn).toEqual({ value: 'cancelled', tone: 'waiting' })
    expect(status.attention).toEqual([])
  })
})

describe('door code status', () => {
  const grant = (
    status: StayStatusFacts['grants'][number]['status'],
    revokeHeld = false,
  ) => ({ status, revokeHeld, accessPointId: 'door', createdAt: new Date(0) })

  test.each([
    [[], 'not_due'],
    [[grant('planned')], 'pending'],
    [[grant('creating')], 'pending'],
    [[grant('confirmed')], 'confirmed'],
    [[grant('failed')], 'failed'],
    [[grant('confirmed', true)], 'held'],
    [[grant('revoke_unverified'), grant('confirmed')], 'revoke_unverified'],
    [[grant('revoked'), grant('expired'), grant('cancelled')], 'not_due'],
  ] as const)('%o is %s', (grants, expected) => {
    expect(stayAdminStatus(facts({ grants })).doorCode.value).toBe(expected)
  })

  test('a stay without an apartment waits for one, and needs attention', () => {
    const status = stayAdminStatus(facts({ hasApartment: false }))
    expect(status.doorCode.value).toBe('waiting_for_apartment')
    expect(status.esti.value).toBe('waiting_for_apartment')
    expect(status.attention).toContain('no_apartment')
  })

  test('a cancelled stay with nothing left shows no code', () => {
    expect(stayAdminStatus(facts({ status: 'cancelled' })).doorCode.value).toBe(
      'none',
    )
  })

  test('failed, held and unverified codes need attention', () => {
    for (const status of ['failed', 'revoke_unverified'] as const) {
      expect(
        stayAdminStatus(facts({ grants: [grant(status)] })).attention,
      ).toContain('door_code')
    }
    expect(
      stayAdminStatus(facts({ grants: [grant('confirmed', true)] })).attention,
    ).toContain('door_code')
  })
})

describe('ЕСТИ status', () => {
  const row = (
    status: StayStatusFacts['registrations'][number]['status'],
    action: StayStatusFacts['registrations'][number]['action'] = 'NEW',
  ) => ({ status, action, due: true })

  test('waits for check-in until a guest is confirmed', () => {
    expect(stayAdminStatus(facts({})).esti.value).toBe('waiting_for_check_in')
    expect(stayAdminStatus(facts({ confirmedGuests: 1 })).esti.value).toBe(
      'ready',
    )
  })

  test('a released stay without guests has its data missing, and needs attention', () => {
    const status = stayAdminStatus(facts({ checkInStatus: 'released' }))
    expect(status.esti.value).toBe('data_missing')
    expect(status.attention).toContain('released_without_guests')
  })

  test('a departed stay with a reminder needs guest details until confirmed in the portal', () => {
    const missing = facts({
      departed: true,
      openAlerts: [{ kind: 'esti_reminder', severity: 'normal', repeats: 0 }],
    })
    expect(stayAdminStatus(missing).esti.value).toBe('data_missing')
    const confirmed = stayAdminStatus({
      ...missing,
      checkInStatus: 'released',
      openAlerts: [],
      estiConfirmedInPortal: true,
    })
    expect(confirmed.esti.value).toBe('confirmed_in_portal')
    expect(confirmed.attention).toEqual([])
  })

  test.each([
    [[row('pending')], 'ready'],
    [[row('exported')], 'exported'],
    [[row('submitted'), row('done_in_portal')], 'submitted'],
    [[row('submitted'), row('pending', 'UPD')], 'correction_due'],
    [[row('submitted'), row('pending', 'DEL')], 'correction_due'],
    [[row('submitted'), row('pending')], 'ready'],
  ] as const)('%o is %s', (registrations, expected) => {
    expect(
      stayAdminStatus(facts({ confirmedGuests: 1, registrations })).esti.value,
    ).toBe(expected)
  })

  test('a correction due needs attention', () => {
    expect(
      stayAdminStatus(
        facts({ registrations: [row('pending', 'UPD')], confirmedGuests: 1 }),
      ).attention,
    ).toContain('esti_correction')
  })

  test('a cancelled stay with nothing reported needs nothing', () => {
    expect(stayAdminStatus(facts({ status: 'cancelled' })).esti.value).toBe(
      'not_needed',
    )
  })
})

describe('needs attention', () => {
  test('a quiet booked stay needs nothing', () => {
    expect(stayAdminStatus(facts({})).attention).toEqual([])
    expect(stayAdminStatus(facts({})).pinned).toBe(false)
  })

  test('an open alert about the stay needs attention', () => {
    const status = stayAdminStatus(
      facts({
        openAlerts: [
          { kind: 'link_not_opened', severity: 'normal', repeats: 0 },
        ],
      }),
    )
    expect(status.attention).toEqual(['open_alert'])
  })

  test('a held code that repeats until resolved is pinned', () => {
    const status = stayAdminStatus(
      facts({
        openAlerts: [{ kind: 'held_code', severity: 'urgent', repeats: 2 }],
      }),
    )
    expect(status.pinned).toBe(true)
  })

  test('each status carries a tone the pill shows', () => {
    const status = stayAdminStatus(
      facts({
        grants: [
          {
            status: 'failed',
            revokeHeld: false,
            accessPointId: 'door',
            createdAt: new Date(0),
          },
        ],
      }),
    )
    expect(status.doorCode.tone).toBe('problem')
    expect(status.link.tone).toBe('waiting')
  })
})

// Stays the owner pages got wrong once, each pinned as a case.
type GrantFact = StayStatusFacts['grants'][number]
const doorGrant = (
  status: GrantFact['status'],
  accessPointId: string,
  minute: number,
): GrantFact => ({
  status,
  revokeHeld: false,
  accessPointId,
  createdAt: new Date(minute * 60_000),
})
type RowFact = StayStatusFacts['registrations'][number]
const regRow = (
  status: RowFact['status'],
  action: RowFact['action'],
  due = true,
): RowFact => ({ status, action, due })
const ALERT = { kind: 'code_changed', severity: 'normal', repeats: 0 } as const

describe('door code: the worst live door', () => {
  test('a failed code on one door is not hidden by a confirmed code on another door', () => {
    const status = stayAdminStatus(
      facts({
        grants: [
          doorGrant('confirmed', 'apartment', 1),
          doorGrant('failed', 'entrance', 2),
        ],
      }),
    )
    expect(status.doorCode.value).toBe('failed')
    expect(status.attention).toContain('door_code')
  })

  test('an old failed code with a newer code on the same door shows the newer one', () => {
    const pending = stayAdminStatus(
      facts({
        grants: [
          doorGrant('failed', 'apartment', 1),
          doorGrant('planned', 'apartment', 2),
        ],
      }),
    )
    expect(pending.doorCode.value).toBe('pending')
    expect(pending.attention).not.toContain('door_code')
    const confirmed = stayAdminStatus(
      facts({
        grants: [
          doorGrant('failed', 'apartment', 1),
          doorGrant('confirmed', 'apartment', 2),
        ],
      }),
    )
    expect(confirmed.doorCode.value).toBe('confirmed')
  })

  test('a failed code replaced by one that was then removed or ended shows no code, not "not due"', () => {
    for (const later of ['revoked', 'expired'] as const) {
      const status = stayAdminStatus(
        facts({
          grants: [
            doorGrant('failed', 'apartment', 1),
            doorGrant(later, 'apartment', 2),
          ],
        }),
      )
      expect(status.doorCode.value).toBe('none')
      expect(status.attention).not.toContain('door_code')
    }
  })

  test('one door confirmed and another still pending is pending', () => {
    const status = stayAdminStatus(
      facts({
        grants: [
          doorGrant('confirmed', 'apartment', 1),
          doorGrant('creating', 'entrance', 2),
        ],
      }),
    )
    expect(status.doorCode.value).toBe('pending')
  })

  test('a failed code newer than the confirmed one on the same door still counts', () => {
    const status = stayAdminStatus(
      facts({
        grants: [
          doorGrant('confirmed', 'apartment', 1),
          doorGrant('failed', 'apartment', 2),
        ],
      }),
    )
    expect(status.doorCode.value).toBe('failed')
  })
})

describe('cancelled and no-show stays get no check-in or guest reasons', () => {
  test('a cancelled stay does not need attention for guests missing', () => {
    const status = stayAdminStatus(
      facts({
        status: 'cancelled',
        checkInStatus: 'completed',
        confirmedGuests: 1,
      }),
    )
    expect(status.attention).not.toContain('guests_missing')
  })

  test('a no-show stay needs nothing for guests missing or released without guests', () => {
    expect(
      stayAdminStatus(
        facts({ noShow: true, checkInStatus: 'completed', confirmedGuests: 1 }),
      ).attention,
    ).toEqual([])
    expect(
      stayAdminStatus(
        facts({ noShow: true, checkInStatus: 'released', confirmedGuests: 0 }),
      ).attention,
    ).toEqual([])
  })
})

describe('ЕСТИ follows esti.corrections_in_csv', () => {
  test('with corrections in the CSV, a pending UPD or DEL is ready, not a correction due', () => {
    for (const action of ['UPD', 'DEL'] as const) {
      const status = stayAdminStatus(
        facts({
          confirmedGuests: 1,
          correctionsInCsv: true,
          registrations: [
            regRow('submitted', 'NEW'),
            regRow('pending', action),
          ],
        }),
      )
      expect(status.esti.value).toBe('ready')
      expect(status.attention).not.toContain('esti_correction')
      expect(status.attention).toContain('esti_waiting')
    }
  })
})

describe('ЕСТИ rows waiting for the export need attention', () => {
  test('a pending NEW row from its arrival day puts the stay in needs attention', () => {
    const status = stayAdminStatus(
      facts({
        checkInStatus: 'completed',
        confirmedGuests: 2,
        registrations: [regRow('pending', 'NEW')],
      }),
    )
    expect(status.esti.value).toBe('ready')
    expect(status.attention).toEqual(['esti_waiting'])
  })

  test('a NEW row before its arrival day is not waiting on the owner yet', () => {
    const status = stayAdminStatus(
      facts({
        checkInStatus: 'completed',
        confirmedGuests: 2,
        registrations: [regRow('pending', 'NEW', false)],
      }),
    )
    expect(status.attention).toEqual([])
  })

  test('a correction kept out of the CSV is a correction due, not a row waiting', () => {
    const status = stayAdminStatus(
      facts({
        confirmedGuests: 1,
        registrations: [regRow('submitted', 'NEW'), regRow('pending', 'UPD')],
      }),
    )
    expect(status.attention).toEqual(['esti_correction'])
  })
})

describe('a departed stay keeps only what is still open', () => {
  test('an open alert, a correction due, a row waiting or a code left on the keypad still need attention', () => {
    const departed = (over: Partial<StayStatusFacts>) =>
      stayAdminStatus(facts({ departed: true, ...over })).attention
    expect(departed({ openAlerts: [ALERT] })).toEqual(['open_alert'])
    expect(
      departed({
        confirmedGuests: 1,
        registrations: [regRow('submitted', 'NEW'), regRow('pending', 'DEL')],
      }),
    ).toEqual(['esti_correction'])
    expect(
      departed({
        confirmedGuests: 1,
        registrations: [regRow('pending', 'NEW')],
      }),
    ).toEqual(['esti_waiting'])
    expect(
      departed({ grants: [doorGrant('revoke_unverified', 'apartment', 1)] }),
    ).toEqual(['door_code'])
  })

  test('check-in, guests and a failed code no longer matter once the stay has departed', () => {
    const status = stayAdminStatus(
      facts({
        departed: true,
        checkInStatus: 'completed',
        confirmedGuests: 1,
        registrations: [regRow('submitted', 'NEW')],
        grants: [doorGrant('failed', 'apartment', 1)],
      }),
    )
    expect(status.attention).toEqual([])
  })
})

describe('a departed stay whose guests were never entered stays on the list', () => {
  const departed = (over: Partial<StayStatusFacts>) =>
    stayAdminStatus(facts({ departed: true, ...over })).attention

  test('guests missing after a completed check-in, with nothing reported to ЕСТИ', () => {
    expect(
      departed({ checkInStatus: 'completed', confirmedGuests: 1 }),
    ).toEqual(['guests_missing'])
  })

  test('released with no guests, with nothing reported to ЕСТИ', () => {
    expect(departed({ checkInStatus: 'released', confirmedGuests: 0 })).toEqual(
      ['released_without_guests'],
    )
  })

  test('drops out once ЕСТИ rows are reported', () => {
    for (const status of ['exported', 'submitted', 'done_in_portal'] as const) {
      expect(
        departed({
          checkInStatus: 'completed',
          confirmedGuests: 1,
          registrations: [regRow(status, 'NEW')],
        }),
      ).toEqual([])
    }
  })

  test('drops out once the guests are entered and their rows are reported', () => {
    expect(
      departed({
        checkInStatus: 'completed',
        confirmedGuests: 2,
        registrations: [regRow('exported', 'NEW'), regRow('exported', 'NEW')],
      }),
    ).toEqual([])
  })

  test('drops out when the guest data is erased or purged', () => {
    expect(
      departed({
        checkInStatus: 'released',
        confirmedGuests: 0,
        purged: true,
      }),
    ).toEqual([])
  })

  test('never for a cancelled or no-show stay', () => {
    expect(
      departed({
        status: 'cancelled',
        checkInStatus: 'released',
        confirmedGuests: 0,
      }),
    ).toEqual([])
    expect(
      departed({
        noShow: true,
        checkInStatus: 'released',
        confirmedGuests: 0,
      }),
    ).toEqual([])
  })
})

describe('open problem reports (spec 3.7)', () => {
  test('an open problem report needs attention, also after departure; a cancelled stay’s too', () => {
    expect(
      stayAdminStatus(
        facts({
          confirmedGuests: 2,
          checkInStatus: 'completed',
          openProblemReports: 2,
        }),
      ).attention,
    ).toContain('open_problem')
    expect(
      stayAdminStatus(facts({ departed: true, openProblemReports: 1 }))
        .attention,
    ).toEqual(['open_problem'])
    expect(
      stayAdminStatus(facts({ status: 'cancelled', openProblemReports: 1 }))
        .attention,
    ).toContain('open_problem')
  })

  test('none open: no problem reason', () => {
    expect(stayAdminStatus(facts({})).attention).not.toContain('open_problem')
  })
})
