// The guest access page's work against a real Postgres: the night contact and the "Report a problem" gate it adds to
// the access view, and the "Code not working?" press, which sends the new alert right after the answer.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  CHECK_IN,
  cipher,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  resetTables,
} from '#/flows/access-flows.test-support'
import type { StartLater } from '#/flows/scheduled/run-now'
import {
  putSetting,
  putStayTimes,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import { loadGuestAccessAnswer, pressCodeNotWorkingAnswer } from './access-work'

const NIGHT_PHONE = '+359 888 000 111'
const ARRIVAL_MORNING = new Date('2027-01-10T07:00:00Z')
const DAY_BEFORE = new Date('2027-01-09T10:00:00Z')
const AT_THE_DOOR = minutesAfter(CHECK_IN, 30)

beforeEach(async () => {
  await resetTables()
  await putStayTimes()
  await putSetting('contact.emergency_phone', NIGHT_PHONE)
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const servicesAt = (now: Date) => testServices(now, { db, cipher }).services

/** A recorder for the work started after the answer. */
function recordStarts(): {
  readonly startLater: StartLater
  count: () => number
} {
  let started = 0
  return {
    startLater: () => {
      started += 1
    },
    count: () => started,
  }
}

async function stayWithDoorAndLockbox(): Promise<string> {
  await insertPoint({ sortOrder: 10 })
  await insertPoint({
    apartmentId: null,
    name: 'Lockbox',
    kind: 'lockbox',
    method: 'static_code',
    role: 'fallback',
    staticCode: '7319',
    sortOrder: 20,
  })
  const stay = await insertStay()
  await completeCheckIn(stay.id, minutesAfter(CHECK_IN, -600))
  return stay.id
}

describe('loadGuestAccessAnswer', () => {
  test('on the arrival day, before check-in, the page carries the night contact and the report link', async () => {
    const stay = await insertStay()

    const answer = await loadGuestAccessAnswer(servicesAt(ARRIVAL_MORNING), {
      stayId: stay.id,
      held: false,
    })

    if (answer.kind !== 'ok') throw new Error('expected the access page')
    expect(answer.view.emergencyPhone).toBe(NIGHT_PHONE)
    expect(answer.view.canReportProblem).toBe(true)
    expect(answer.view.serverNow).toEqual(ARRIVAL_MORNING)
  })

  test('the day before arrival, with no code, there is no night contact and no report link', async () => {
    const stay = await insertStay()

    const answer = await loadGuestAccessAnswer(servicesAt(DAY_BEFORE), {
      stayId: stay.id,
      held: false,
    })

    if (answer.kind !== 'ok') throw new Error('expected the access page')
    expect(answer.view.emergencyPhone).toBeNull()
    expect(answer.view.canReportProblem).toBe(false)
  })

  test('a stay that does not exist is unavailable', async () => {
    const answer = await loadGuestAccessAnswer(servicesAt(ARRIVAL_MORNING), {
      stayId: '019b0000-0000-7000-8000-00000000dead',
      held: false,
    })

    expect(answer).toEqual({ kind: 'unavailable' })
  })
})

describe('pressCodeNotWorkingAnswer', () => {
  test('a first press reports and starts the alert delivery; a second one does neither', async () => {
    const stayId = await stayWithDoorAndLockbox()
    const services = servicesAt(AT_THE_DOOR)
    const starts = recordStarts()

    const first = await pressCodeNotWorkingAnswer(
      services,
      { stayId, held: false },
      starts.startLater,
    )
    const second = await pressCodeNotWorkingAnswer(
      services,
      { stayId, held: false },
      starts.startLater,
    )

    expect(first).toEqual({ kind: 'ok', outcome: 'reported' })
    expect(second).toEqual({ kind: 'ok', outcome: 'already_reported' })
    expect(starts.count()).toBe(1)
  })
})
