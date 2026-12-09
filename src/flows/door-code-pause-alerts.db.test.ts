// The door-code pause reminder against a real Postgres: while door codes are paused, one urgent alert when a stay
// arrives within a day or a code is waiting to be removed; it stays until the pause is lifted, and then resolves.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import {
  DAY_BEFORE,
  DEV_A10,
  TIMES,
  confirmCodes,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  setGrantStatus,
  updateStay,
} from './access-flows.test-support'
import {
  LEAD_NAME,
  alertRows,
  openRows,
  raiseDeps,
  resetAlertTables,
  setLeadName,
} from './alert-flows.test-support'
import {
  PAUSE_ARRIVAL_HOURS,
  raiseDoorCodePauseAlerts,
} from './door-code-pause-alerts'

/** Check-in is 2027-01-10 15:00 Sofia: 23 hours ahead, inside the reminder window. */
const ARRIVING_SOON = minutesAfter(DAY_BEFORE, 120)
/** 25 hours before check-in: outside the window. */
const ARRIVING_LATER = DAY_BEFORE

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

const run = (now: Date, paused: boolean) =>
  raiseDoorCodePauseAlerts({
    ...raiseDeps(now),
    stayTimes: TIMES,
    doorCodesPaused: paused,
  })

const pauseAlerts = async () =>
  (await openRows()).filter((r) => r.kind === 'door_codes_paused')

describe('raiseDoorCodePauseAlerts', () => {
  test('the window is about a day', () => {
    expect(PAUSE_ARRIVAL_HOURS).toBe(24)
  })

  test('paused with a stay arriving within a day: one urgent alert that names counts, dates and settings, no name', async () => {
    const { id } = await insertStay()
    await setLeadName(id, LEAD_NAME)

    await run(ARRIVING_SOON, true)
    await run(minutesAfter(ARRIVING_SOON, 5), true)

    const open = await pauseAlerts()
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ severity: 'urgent', repeats: 1 })
    expect(open[0]?.body).toContain('1 stay arrives')
    expect(open[0]?.body).toContain('2027-01-10')
    expect(open[0]?.body).toContain('/admin/settings')
    expect(JSON.stringify(open)).not.toContain(LEAD_NAME)
  })

  test('paused with no stay arriving within a day and no code to remove: no alert', async () => {
    await insertStay()

    await run(ARRIVING_LATER, true)

    expect(await pauseAlerts()).toEqual([])
  })

  test('a cancelled stay arriving soon is not counted', async () => {
    await insertStay({ status: 'cancelled' })

    await run(ARRIVING_SOON, true)

    expect(await pauseAlerts()).toEqual([])
  })

  test('paused with a code waiting to be removed (a revoke not yet done) raises it, whatever the arrivals', async () => {
    await insertPoint({ deviceId: DEV_A10 })
    const { id } = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    await setGrantStatus((await onlyGrant(id)).id, 'revoking')

    await run(ARRIVING_LATER, true)

    const open = await pauseAlerts()
    expect(open).toHaveLength(1)
    expect(open[0]?.body).toContain('1 door code')
  })

  test('a code still on the keypad for a stay that was cancelled counts as waiting to be removed', async () => {
    await insertPoint({ deviceId: DEV_A10 })
    const { id } = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    await updateStay(id, { status: 'cancelled' })

    await run(ARRIVING_LATER, true)

    expect(await pauseAlerts()).toHaveLength(1)
  })

  test('the alert is held while paused even when the reason goes away, and resolves once the pause is lifted', async () => {
    await insertStay()
    await run(ARRIVING_SOON, true)
    expect(await pauseAlerts()).toHaveLength(1)

    // Still paused, the stay now arrived days ago: the reminder stays until the pause ends.
    await run(new Date('2027-01-13T12:00:00Z'), true)
    expect(await pauseAlerts()).toHaveLength(1)

    await run(new Date('2027-01-13T12:05:00Z'), false)

    expect(await pauseAlerts()).toEqual([])
    const all = await alertRows()
    expect(
      all.filter((r) => r.kind === 'door_codes_paused' && r.resolved),
    ).toHaveLength(1)
  })

  test('not paused: nothing is raised however near the arrival', async () => {
    await insertStay()

    await run(ARRIVING_SOON, false)

    expect(await pauseAlerts()).toEqual([])
  })
})
