// The guest access page's data against a real Postgres: what shows at each stage, codes decrypted only when shown,
// first_shown_at set once, the lockbox fallback with fallback_shown_at and its audit row written once.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { markChatSent } from '#/modules/access/index.server'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import {
  CHECK_IN,
  CHECK_OUT,
  DAY_BEFORE,
  DEV_A10,
  TIMES,
  auditRows,
  captureLogs,
  cipher,
  completeCheckIn,
  confirmCodes,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  reconcileDepsAt,
  SETTINGS,
  PREFIX,
  sequenceRandom,
  resetTables,
  updateStay,
} from './access-flows.test-support'
import { loadGuestAccess } from './load-guest-access'
import { newDoorCode } from './new-door-code'
import { reconcileAccess } from './reconcile-access'

const LOCKBOX = '7319'
const ENTRANCE_TEXT = { en: 'Ring 10', bg: 'Звънец 10' }
const ARRIVAL_DAY = new Date('2027-01-10T10:00:00Z')
const SECOND_DAY_BEFORE = new Date('2027-01-11T12:00:00Z')
const SECOND_ARRIVAL_DAY = new Date('2027-01-12T10:00:00Z')

const depsAt = (now: Date) => ({ db, cipher, now: () => now, stayTimes: TIMES })

async function setUpPoints(): Promise<{
  readonly door: string
  readonly lockbox: string
}> {
  const door = await insertPoint({ sortOrder: 10 })
  await insertPoint({
    apartmentId: null,
    name: 'Entrance',
    kind: 'building_entrance',
    method: 'instructions',
    showFrom: 'always',
    instructions: ENTRANCE_TEXT,
    sortOrder: 1,
  })
  const lockbox = await insertPoint({
    apartmentId: null,
    name: 'Lockbox',
    kind: 'lockbox',
    method: 'static_code',
    role: 'fallback',
    staticCode: LOCKBOX,
    sortOrder: 20,
  })
  return { door, lockbox }
}

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('loadGuestAccess', () => {
  test('before check-in: only the always-shown directions; the door (after check-in) and its code wait', async () => {
    await setUpPoints()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(ARRIVAL_DAY))

    expect(page?.items.map((i) => [i.name, i.code.kind])).toEqual([
      ['Entrance', 'none'],
    ])
    expect(page?.items[0]?.instructions).toEqual(ENTRANCE_TEXT)
    expect(page?.isCheckedIn).toBe(false)
    expect((await onlyGrant(stay.id)).firstShownAt).toBeNull()
  })

  test('after check-in with a confirmed code: the PIN shows and first_shown_at is set once', async () => {
    const { door } = await setUpPoints()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    await completeCheckIn(stay.id, DAY_BEFORE)
    const grant = await onlyGrant(stay.id)

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(ARRIVAL_DAY))
    await loadGuestAccess(
      { stayId: stay.id },
      depsAt(minutesAfter(ARRIVAL_DAY, 60)),
    )

    expect(page).toMatchObject({
      kind: 'access',
      isCheckedIn: true,
      fallback: null,
      window: { startsAt: CHECK_IN, endsAt: CHECK_OUT },
    })
    expect(page?.items.find((i) => i.accessPointId === door)?.code).toEqual({
      kind: 'pin',
      pin: grant.pin,
    })
    expect((await onlyGrant(stay.id)).firstShownAt).toEqual(ARRIVAL_DAY)
  })

  test('after check-out the page shows no code, the fixed one included, and first_shown_at stays empty', async () => {
    const { door } = await setUpPoints()
    await insertPoint({
      apartmentId: null,
      name: 'Front door',
      kind: 'building_entrance',
      method: 'static_code',
      showFrom: 'always',
      staticCode: LOCKBOX,
      sortOrder: 2,
    })
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    await completeCheckIn(stay.id, DAY_BEFORE)
    const afterOut = minutesAfter(CHECK_OUT, 30)

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(afterOut))

    expect(page).toMatchObject({ kind: 'access', isAfterCheckOut: true })
    expect(
      page?.items.filter((i) => i.code.kind !== 'none').map((i) => i.name),
    ).toEqual([])
    expect(page?.items.some((i) => i.accessPointId === door)).toBe(true)
    expect((await onlyGrant(stay.id)).firstShownAt).toBeNull()
  })

  test('arrival day, checked in, code not confirmed: the lockbox code shows; fallback_shown_at and lockbox_code_shown are written once', async () => {
    const { lockbox } = await setUpPoints()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })
    provider.dropNextCreate()
    await reconcileAccess(reconcileDepsAt(provider, DAY_BEFORE))
    await completeCheckIn(stay.id, DAY_BEFORE)

    const logs = await captureLogs(async () => {
      const page = await loadGuestAccess(
        { stayId: stay.id },
        depsAt(ARRIVAL_DAY),
      )
      expect(page).toMatchObject({ fallback: 'code_not_confirmed' })
      expect(
        page?.items.find((i) => i.accessPointId === lockbox),
      ).toMatchObject({
        isFallback: true,
        code: { kind: 'static', code: LOCKBOX },
      })
    })
    const again = await loadGuestAccess(
      { stayId: stay.id },
      depsAt(minutesAfter(ARRIVAL_DAY, 30)),
    )

    expect(again?.fallback).toBe('shown_before')
    const stored = await db.execute(
      sql`select fallback_shown_at from stay where id = ${stay.id}`,
    )
    expect(new Date(String(stored.rows[0]?.fallback_shown_at))).toEqual(
      ARRIVAL_DAY,
    )
    expect(await auditRows()).toEqual([
      { action: 'lockbox_code_shown', details: { accessPointId: lockbox } },
    ])
    expect(logs).not.toContain(LOCKBOX)
  })

  test('a check-in completed a minute ago with its code being created: "being prepared", no lockbox until the grace ends', async () => {
    await setUpPoints()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })
    provider.dropNextCreate()
    await reconcileAccess(reconcileDepsAt(provider, DAY_BEFORE))
    await completeCheckIn(stay.id, minutesAfter(ARRIVAL_DAY, -1))

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(ARRIVAL_DAY))

    expect(page?.fallback).toBeNull()
    expect(page?.items.some((i) => i.isFallback)).toBe(false)
    const stored = await db.execute(
      sql`select fallback_shown_at from stay where id = ${stay.id}`,
    )
    expect(stored.rows[0]?.fallback_shown_at).toBeNull()
    const later = await loadGuestAccess(
      { stayId: stay.id },
      depsAt(minutesAfter(ARRIVAL_DAY, 2)),
    )
    expect(later?.fallback).toBe('code_not_confirmed')
  })

  test('a confirmed code whose PIN cannot be read: "being prepared" and the lockbox fallback', async () => {
    const { door, lockbox } = await setUpPoints()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    await completeCheckIn(stay.id, DAY_BEFORE)
    const grant = await onlyGrant(stay.id)
    // Encrypted for another row: it no longer decrypts here.
    const wrongRow = cipher.encrypt(
      { table: 'access_grant', column: 'pin_enc', rowId: stay.id },
      JSON.stringify('123456'),
    )
    await db.execute(
      sql`update access_grant set pin_enc = ${wrongRow} where id = ${grant.id}`,
    )

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(ARRIVAL_DAY))

    expect(page?.items.find((i) => i.accessPointId === door)?.code).toEqual({
      kind: 'preparing',
    })
    expect(page?.fallback).toBe('code_not_confirmed')
    expect(page?.items.map((i) => i.accessPointId)).toContain(lockbox)
  })

  test('a cancelled stay without a held code: no access, only the always-shown directions', async () => {
    await setUpPoints()
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE)
    await updateStay(stay.id, { status: 'cancelled' })

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(ARRIVAL_DAY))

    expect(page?.kind).toBe('no_access')
    expect(page?.items.map((i) => i.name)).toEqual(['Entrance'])
  })

  test.each(['page', 'chat'])(
    'a replacement PIN is flagged for a day after the first page view when the original was given by %s',
    async (channel) => {
      const { door } = await setUpPoints()
      const stay = await insertStay()
      await confirmCodes(
        createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }),
      )
      await completeCheckIn(stay.id, DAY_BEFORE)
      if (channel === 'chat') {
        await markChatSent(db, (await onlyGrant(stay.id)).id, ARRIVAL_DAY)
      } else {
        const first = await loadGuestAccess(
          { stayId: stay.id },
          depsAt(ARRIVAL_DAY),
        )
        expect(
          first?.items.find((i) => i.accessPointId === door)?.codeChanged,
        ).toBe(false)
      }
      const provider = createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })
      const renewed = await newDoorCode(
        { stayId: stay.id },
        {
          db,
          cipher,
          now: () => minutesAfter(ARRIVAL_DAY, 5),
          settings: SETTINGS,
          stayTimes: TIMES,
          prefix: PREFIX,
          random: sequenceRandom('7351924'),
        },
      )
      expect(renewed.ok).toBe(true)
      await confirmCodes(provider, minutesAfter(ARRIVAL_DAY, 10))

      const pageAt = (minutes: number) =>
        loadGuestAccess(
          { stayId: stay.id },
          depsAt(minutesAfter(ARRIVAL_DAY, minutes)),
        )
      const changed = (page: Awaited<ReturnType<typeof pageAt>>) =>
        page?.items.find((i) => i.accessPointId === door)

      const seen = await pageAt(20)
      expect(changed(seen)).toMatchObject({
        code: { kind: 'pin', pin: '735192' },
        codeChanged: true,
      })
      expect(changed(await pageAt(60))?.codeChanged).toBe(true)
      expect(changed(await pageAt(60 * 25))?.codeChanged).toBe(false)
    },
  )

  test("two back-to-back stays on one keypad: each page shows its own PIN and never the other stay's", async () => {
    const { door } = await setUpPoints()
    const first = await insertStay()
    const second = await insertStay({
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-14',
    })
    // One keypad for both; the second stay's code is only planned once its own arrival is near.
    const keypad = createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })
    await confirmCodes(keypad)
    await confirmCodes(keypad, SECOND_DAY_BEFORE)
    await completeCheckIn(first.id, DAY_BEFORE)
    await completeCheckIn(second.id, DAY_BEFORE)
    const firstPin = (await onlyGrant(first.id)).pin
    const secondPin = (await onlyGrant(second.id)).pin
    expect(firstPin).not.toBe(secondPin)

    const pinOn = async (stayId: string, now: Date) => {
      const page = await loadGuestAccess({ stayId }, depsAt(now))
      return page?.items.find((i) => i.accessPointId === door)?.code
    }

    expect(await pinOn(first.id, ARRIVAL_DAY)).toEqual({
      kind: 'pin',
      pin: firstPin,
    })
    expect(await pinOn(second.id, SECOND_ARRIVAL_DAY)).toEqual({
      kind: 'pin',
      pin: secondPin,
    })
  })

  test('a point has its Bulgarian name with it; a stored label it cannot read is none', async () => {
    await setUpPoints()
    await db.execute(sql`
      update access_point set label = ${JSON.stringify({ en: 'Entrance', bg: 'Вход' })}::jsonb
      where name = 'Entrance'`)
    const stay = await insertStay()

    const page = await loadGuestAccess({ stayId: stay.id }, depsAt(ARRIVAL_DAY))

    expect(page?.items[0]).toMatchObject({
      name: 'Entrance',
      label: { en: 'Entrance', bg: 'Вход' },
    })
    await db.execute(
      sql`update access_point set label = '"Вход"'::jsonb where name = 'Entrance'`,
    )
    const unreadable = await loadGuestAccess(
      { stayId: stay.id },
      depsAt(ARRIVAL_DAY),
    )
    expect(unreadable?.items[0]?.label).toBeNull()
  })

  test('an unknown stay is null', async () => {
    const page = await loadGuestAccess(
      { stayId: '01a00000-0000-7000-8000-000000000000' },
      depsAt(ARRIVAL_DAY),
    )

    expect(page).toBeNull()
  })
})
