// The work a guest action starts at once, against a real Postgres with fake adapters and a fixed clock: the door-code
// reconcile after check-in and the alert delivery after "Code not working?", both only under the 5-minute job's
// lease, never while the job holds it, and the reconcile not near SwitchBot's daily call limit.
import { sql } from 'drizzle-orm'
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { createJobLease } from '#/platform/jobs/lease'
import {
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
} from '../access-flows.test-support'
import { raiseDirect } from '../alert-flows.test-support'
import { SWITCHBOT_CALLS_KEY } from '#/platform/state/integration-state'
import { EVERY_5_MINUTES } from './every-5-minutes'
import {
  KEYPAD_A10,
  putStayTimes,
  resetJobTables,
  testServices,
} from './jobs.test-support'
import {
  CONFIRM_FOLLOW_UP_MS,
  DELIVER_RETRY_MS,
  deliverAlertsNow,
  reconcileAfterCheckIn,
} from './run-now'
import type { StartLater } from './run-now'

// A week before arrival: outside the 48 h lead, so only the completed check-in makes the code due.
const NOW = new Date('2027-01-03T10:00:00Z')
const OTHER_HOLDER = 'the-running-job'

beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
})
afterEach(async () => {
  await createJobLease(db).release(EVERY_5_MINUTES, OTHER_HOLDER)
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

/** A booked A10 stay with its keypad, checked in a week ahead. */
async function checkedInStay(): Promise<string> {
  await insertPoint({ deviceId: KEYPAD_A10 })
  const { id } = await insertStay()
  await completeCheckIn(id, NOW)
  return id
}

async function grantStatuses(stayId: string): Promise<readonly string[]> {
  const result = await db.execute<{ status: string }>(
    sql`select status from access_grant where stay_id = ${stayId}`,
  )
  return result.rows.map((row) => row.status)
}

/** Work scheduled for later, held so a test runs it when it wants (the delay is recorded, never waited for). */
function heldLater(): {
  readonly later: StartLater
  readonly delays: () => readonly (number | undefined)[]
  readonly runAll: () => Promise<readonly unknown[]>
} {
  let held: ReadonlyArray<{
    readonly work: () => Promise<unknown>
    readonly delayMs: number | undefined
  }> = []
  return {
    later: (work, delayMs) => {
      held = [...held, { work, delayMs }]
    },
    delays: () => held.map((item) => item.delayMs),
    runAll: async () => {
      const due = held
      held = []
      return Promise.all(due.map((item) => item.work()))
    },
  }
}

async function leaseRows(): Promise<number> {
  const result = await db.execute(
    sql`select 1 from job_lease where name = ${EVERY_5_MINUTES}`,
  )
  return result.rows.length
}

describe('reconcileAfterCheckIn', () => {
  test('creates the door code at once and gives the lease back', async () => {
    const stayId = await checkedInStay()
    const t = testServices(NOW)

    expect(
      await reconcileAfterCheckIn(t.services, stayId, heldLater().later),
    ).toBe('done')

    expect(await grantStatuses(stayId)).toEqual(['creating'])
    expect(t.provider.calls.map((c) => c.method)).toEqual([
      'listCodes',
      'createCode',
    ])
    expect(await leaseRows()).toBe(0)
  })

  test('a code it created is confirmed by one follow-up run about a minute later', async () => {
    const stayId = await checkedInStay()
    const t = testServices(NOW)
    const held = heldLater()

    expect(await reconcileAfterCheckIn(t.services, stayId, held.later)).toBe(
      'done',
    )
    expect(await grantStatuses(stayId)).toEqual(['creating'])
    expect(held.delays()).toEqual([CONFIRM_FOLLOW_UP_MS])

    expect(await held.runAll()).toEqual(['done'])

    expect(await grantStatuses(stayId)).toEqual(['confirmed'])
    expect(t.provider.calls.map((c) => c.method)).toEqual([
      'listCodes',
      'createCode',
      'listCodes',
    ])
    expect(held.delays()).toEqual([])
    expect(await leaseRows()).toBe(0)
  })

  test('the follow-up skips while the lease is held, and is not retried', async () => {
    const stayId = await checkedInStay()
    const t = testServices(NOW)
    const held = heldLater()
    await reconcileAfterCheckIn(t.services, stayId, held.later)
    await createJobLease(db).take(EVERY_5_MINUTES, OTHER_HOLDER, 600)

    expect(await held.runAll()).toEqual(['lease_held'])

    expect(await grantStatuses(stayId)).toEqual(['creating'])
    expect(held.delays()).toEqual([])
  })

  test('no follow-up when the run created nothing', async () => {
    const stayId = await checkedInStay()
    const t = testServices(NOW)
    const held = heldLater()
    await reconcileAfterCheckIn(t.services, stayId, held.later)
    await held.runAll()

    expect(await reconcileAfterCheckIn(t.services, stayId, held.later)).toBe(
      'done',
    )
    expect(held.delays()).toEqual([])
  })

  test('retries a busy check-in once and still confirms a new code', async () => {
    const stayId = await checkedInStay()
    const t = testServices(NOW)
    const held = heldLater()
    const lease = createJobLease(db)
    await lease.take(EVERY_5_MINUTES, OTHER_HOLDER, 600)
    expect(await reconcileAfterCheckIn(t.services, stayId, held.later)).toBe(
      'lease_held',
    )
    expect(held.delays()).toEqual([DELIVER_RETRY_MS])
    await lease.release(EVERY_5_MINUTES, OTHER_HOLDER)
    expect(await held.runAll()).toEqual(['done'])
    expect(held.delays()).toEqual([CONFIRM_FOLLOW_UP_MS])
    expect(await held.runAll()).toEqual(['done'])
    expect(await grantStatuses(stayId)).toEqual(['confirmed'])
  })

  test('skips while the 5-minute job holds its lease: the job does it', async () => {
    const stayId = await checkedInStay()
    await createJobLease(db).take(EVERY_5_MINUTES, OTHER_HOLDER, 600)
    const t = testServices(NOW)

    expect(
      await reconcileAfterCheckIn(t.services, stayId, heldLater().later),
    ).toBe('lease_held')

    expect(await grantStatuses(stayId)).toEqual([])
    expect(t.provider.calls).toEqual([])
  })

  test('skips once the day has used half of the SwitchBot call limit', async () => {
    const stayId = await checkedInStay()
    await db.execute(sql`
      insert into integration_state (key, value)
      values (${SWITCHBOT_CALLS_KEY}, ${JSON.stringify({ day: '2027-01-03', calls: 5_000 })}::jsonb)`)
    const t = testServices(NOW)

    expect(
      await reconcileAfterCheckIn(t.services, stayId, heldLater().later),
    ).toBe('near_call_limit')
    expect(t.provider.calls).toEqual([])
  })

  test('yesterday’s calls do not count against today', async () => {
    const stayId = await checkedInStay()
    await db.execute(sql`
      insert into integration_state (key, value)
      values (${SWITCHBOT_CALLS_KEY}, ${JSON.stringify({ day: '2027-01-02', calls: 9_000 })}::jsonb)`)
    const t = testServices(NOW)

    expect(
      await reconcileAfterCheckIn(t.services, stayId, heldLater().later),
    ).toBe('done')
    expect(await grantStatuses(stayId)).toEqual(['creating'])
  })

  test('without SwitchBot configured, nothing runs', async () => {
    const stayId = await checkedInStay()
    const t = testServices(NOW, { access: null })

    expect(
      await reconcileAfterCheckIn(t.services, stayId, heldLater().later),
    ).toBe('not_configured')
    expect(await leaseRows()).toBe(0)
  })
})

describe('deliverAlertsNow', () => {
  test('sends the open alert at once and gives the lease back', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    const t = testServices(NOW)

    expect(await deliverAlertsNow(t.services, heldLater().later)).toBe('done')

    expect(t.email.sent).toHaveLength(1)
    expect(await leaseRows()).toBe(0)
  })

  test('logs the reason it was asked for: the code report by default, a problem report when told', async () => {
    const lines: string[] = []
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: unknown) => {
        lines.push(String(chunk))
        return true
      })
    try {
      const t = testServices(NOW)
      await deliverAlertsNow(t.services, heldLater().later)
      await deliverAlertsNow(t.services, heldLater().later, 'problem_report')
    } finally {
      write.mockRestore()
    }
    const reasons = lines
      .filter((line) => line.includes('run_now_done'))
      .map((line) => (JSON.parse(line) as { reason: string }).reason)
    expect(reasons).toEqual(['code_not_working', 'problem_report'])
  })

  test('sends nothing while the 5-minute job holds its lease (no overlapping deliveries)', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    await createJobLease(db).take(EVERY_5_MINUTES, OTHER_HOLDER, 600)
    const t = testServices(NOW)

    expect(await deliverAlertsNow(t.services, heldLater().later)).toBe(
      'lease_held',
    )

    expect(t.email.sent).toEqual([])
    expect(t.telegram.sent).toEqual([])
  })

  test('with the lease held, it tries once more about 30 seconds later and delivers then', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    await createJobLease(db).take(EVERY_5_MINUTES, OTHER_HOLDER, 600)
    const t = testServices(NOW)
    const held = heldLater()

    expect(await deliverAlertsNow(t.services, held.later)).toBe('lease_held')
    expect(held.delays()).toEqual([DELIVER_RETRY_MS])
    await createJobLease(db).release(EVERY_5_MINUTES, OTHER_HOLDER)

    expect(await held.runAll()).toEqual(['done'])

    expect(t.email.sent).toHaveLength(1)
    expect(held.delays()).toEqual([])
    expect(await leaseRows()).toBe(0)
  })

  test('the retry is the only one: held again, it gives up and leaves it to the job', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    await createJobLease(db).take(EVERY_5_MINUTES, OTHER_HOLDER, 600)
    const t = testServices(NOW)
    const held = heldLater()
    await deliverAlertsNow(t.services, held.later)

    expect(await held.runAll()).toEqual(['lease_held'])

    expect(held.delays()).toEqual([])
    expect(t.email.sent).toEqual([])
  })
})
