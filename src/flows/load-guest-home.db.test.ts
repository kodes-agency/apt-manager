// The guest home page's data against a real Postgres: the stage and next step from the stay's times and check-in,
// directions from the first visit, the waiting-for-apartment case, and the neutral notice for a held or cancelled
// stay. No code is ever in the result.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  CHECK_IN,
  CHECK_OUT,
  TIMES,
  cipher,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  resetTables,
  updateStay,
} from './access-flows.test-support'
import { loadGuestHomePage } from './load-guest-home'

const ENTRANCE = { en: 'Ring 10', bg: 'Звънец 10' }
const DAY_BEFORE_NOON = new Date('2027-01-09T10:00:00Z')
const ARRIVAL_MORNING = new Date('2027-01-10T06:00:00Z')
const DURING = new Date('2027-01-11T10:00:00Z')

const depsAt = (now: Date) => ({ db, cipher, now: () => now, stayTimes: TIMES })

/** What the guest page's server function builds its home from: the page loader, minus the stay it also returns. */
async function loadHomeResult(
  input: { readonly stayId: string; readonly held: boolean },
  deps: ReturnType<typeof depsAt>,
) {
  return (await loadGuestHomePage(input, deps))?.result ?? null
}

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

async function setUpPoints(): Promise<void> {
  await insertPoint({ sortOrder: 10 })
  await insertPoint({
    apartmentId: null,
    name: 'Entrance',
    kind: 'building_entrance',
    method: 'instructions',
    showFrom: 'always',
    instructions: ENTRANCE,
    sortOrder: 1,
  })
  await insertPoint({
    apartmentId: null,
    name: 'Lockbox',
    kind: 'lockbox',
    method: 'static_code',
    role: 'fallback',
    staticCode: '7319',
    sortOrder: 20,
  })
}

async function homeOf(
  stayId: string,
  now: Date,
  held = false,
): Promise<
  Extract<Awaited<ReturnType<typeof loadHomeResult>>, { kind: 'home' }>
> {
  const result = await loadHomeResult({ stayId, held }, depsAt(now))
  if (result?.kind !== 'home') throw new Error('expected the home page')
  return result
}

describe('loadGuestHomePage', () => {
  test('before arrival, not checked in: check in is next, directions show, no code does', async () => {
    await setUpPoints()
    const stay = await insertStay()

    const { home } = await homeOf(stay.id, DAY_BEFORE_NOON)

    expect(home).toMatchObject({
      stage: 'before_arrival',
      nextStep: 'check_in',
      checkInDone: false,
      waitingForApartment: false,
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
      checkInAt: CHECK_IN.toISOString(),
    })
    expect(home.directions).toEqual([
      { name: 'Entrance', label: null, instructions: ENTRANCE },
    ])
    expect(home.apartmentName).toEqual(expect.any(String))
    expect(JSON.stringify(home)).not.toContain('7319')
  })

  test('checked in, on the arrival day: see your code', async () => {
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE_NOON)

    const { home } = await homeOf(stay.id, ARRIVAL_MORNING)

    expect(home).toMatchObject({
      stage: 'arrival_day',
      nextStep: 'see_code',
      checkInDone: true,
    })
  })

  test('during the stay: enjoy; after it: thanks and no directions', async () => {
    await setUpPoints()
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE_NOON)

    expect((await homeOf(stay.id, DURING)).home).toMatchObject({
      stage: 'during_stay',
      nextStep: 'enjoy',
    })
    const after = (await homeOf(stay.id, new Date('2027-01-12T10:00:00Z'))).home
    expect(after).toMatchObject({ stage: 'after_stay', nextStep: 'thanks' })
    expect(after.directions).toEqual([])
  })

  test('on the departure day until check-out time: the check-out step, then thanks (decision 167)', async () => {
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE_NOON)

    const morning = (await homeOf(stay.id, new Date('2027-01-12T06:00:00Z')))
      .home
    expect(morning).toMatchObject({
      stage: 'during_stay',
      nextStep: 'check_out',
      checkOutAt: CHECK_OUT.toISOString(),
      hasBookingChat: true,
    })
    const atCheckOut = (await homeOf(stay.id, CHECK_OUT)).home
    expect(atCheckOut).toMatchObject({ nextStep: 'thanks' })
  })

  test('a late check-out override keeps the check-out step until the new time', async () => {
    const late = new Date('2027-01-12T12:00:00Z') // 14:00 Sofia
    const stay = await insertStay({ checkOutAt: late })
    await completeCheckIn(stay.id, DAY_BEFORE_NOON)

    const noon = (await homeOf(stay.id, new Date('2027-01-12T10:00:00Z'))).home
    expect(noon).toMatchObject({
      nextStep: 'check_out',
      checkOutAt: late.toISOString(),
    })
  })

  test('a direct booking has no booking chat to ask in', async () => {
    const stay = await insertStay({ channel: 'direct' })
    const { home } = await homeOf(stay.id, DURING)
    expect(home.hasBookingChat).toBe(false)
  })

  test('a Booking.com stay without an apartment: confirming wording, shared directions, no apartment name', async () => {
    await setUpPoints()
    const stay = await insertStay({ apartmentId: null })
    await completeCheckIn(stay.id, DAY_BEFORE_NOON)

    const { home } = await homeOf(stay.id, ARRIVAL_MORNING)

    expect(home).toMatchObject({
      waitingForApartment: true,
      apartmentName: null,
      nextStep: 'confirming',
    })
    expect(home.directions.map((d) => d.name)).toEqual(['Entrance'])
  })

  test('an entrance with a static code shows its instructions from the first visit, never its code', async () => {
    await insertPoint({
      apartmentId: null,
      name: 'Keypad entrance',
      kind: 'building_entrance',
      method: 'static_code',
      showFrom: 'always',
      staticCode: '4826',
      instructions: ENTRANCE,
      sortOrder: 1,
    })
    const stay = await insertStay()

    const before = (await homeOf(stay.id, DAY_BEFORE_NOON)).home
    await completeCheckIn(stay.id, DAY_BEFORE_NOON)
    const checkedIn = (await homeOf(stay.id, ARRIVAL_MORNING)).home

    for (const home of [before, checkedIn]) {
      expect(home.directions).toEqual([
        { name: 'Keypad entrance', label: null, instructions: ENTRANCE },
      ])
      expect(JSON.stringify(home)).not.toContain('4826')
    }
  })

  test('a held link shows only the notice', async () => {
    const stay = await insertStay()
    const result = await loadHomeResult(
      { stayId: stay.id, held: true },
      depsAt(DURING),
    )
    expect(result).toEqual({ kind: 'notice' })
  })

  test('a cancelled stay shows only the notice', async () => {
    const stay = await insertStay()
    await updateStay(stay.id, { status: 'cancelled' })
    const result = await loadHomeResult(
      { stayId: stay.id, held: false },
      depsAt(DURING),
    )
    expect(result).toEqual({ kind: 'notice' })
  })

  test('an unknown stay gives null', async () => {
    const result = await loadHomeResult(
      { stayId: '019b0000-0000-7000-8000-00000000ffff', held: false },
      depsAt(DURING),
    )
    expect(result).toBeNull()
  })
})
