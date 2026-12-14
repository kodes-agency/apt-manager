// The stays repo against a real Postgres: an unreadable lead name, the read model, the owner's writes, the fallback
// mark and the purges.
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { now } from './model/apply.fixtures'
import { getStayRecord, listStaysInWindow } from './repo'
import {
  clearLeftEarly,
  clearOwnerNoShow,
  clearTimeOverride,
  markFallbackShown,
  markLeftEarly,
  markNoShow,
  purgeBeds24EventsBefore,
  purgeStayPersonalData,
  setLinkItemId,
  setTimeOverride,
} from './repo-writes'
import { stay } from './schema'
import {
  db,
  cipher,
  FIRST_BOOKING,
  later,
  applySnapshot,
  createStay,
  eventsOf,
} from './repo.test-support'

// Every table emptied first: the window reads see the whole stay table, so rows another file left behind would count.
beforeEach(() => resetDatabase(db))

afterAll(async () => {
  await db.$client.end()
})

describe('an unreadable lead name', () => {
  const GARBAGE = 'v1:not-a-real-ciphertext'

  async function corruptedStay(index = 0) {
    const { id } = await createStay(index)
    await db.update(stay).set({ leadNameEnc: GARBAGE }).where(eq(stay.id, id))
    return id
  }

  async function storedName(id: string) {
    return (
      await db
        .select({ enc: stay.leadNameEnc })
        .from(stay)
        .where(eq(stay.id, id))
    ).at(0)?.enc
  }

  test('lists the stay with no name and the flag, and a readable one with the flag off', async () => {
    const bad = await corruptedStay(0)
    const good = await createStay(1)

    const listed = await listStaysInWindow(db, cipher, {
      fromDay: '2000-01-01',
      toDay: '2999-12-31',
    })

    const records = listed.ok ? listed.value : []
    expect(records.find((r) => r.id === bad)).toMatchObject({
      leadName: null,
      leadNameUnreadable: true,
    })
    expect(records.find((r) => r.id === good.id)).toMatchObject({
      leadName: 'Ivana Petrova',
      leadNameUnreadable: false,
    })
  })

  test('an update from Beds24 without a name keeps the stored value instead of wiping it', async () => {
    const id = await corruptedStay()

    const { result } = await applySnapshot(
      later(0, { leadName: null, numAdult: 3 }, 5),
    )

    expect(result.ok).toBe(true)
    expect((await getStayRecord(db, cipher, id))?.numAdult).toBe(3)
    expect(await storedName(id)).toBe(GARBAGE)
  })

  test('an update that brings a name writes a fresh value and the stay reads again', async () => {
    const id = await corruptedStay()

    await applySnapshot(later(0, { leadName: 'Мария Тестова' }, 5))

    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      leadName: 'Мария Тестова',
      leadNameUnreadable: false,
    })
  })

  describe('without decrypting the name (decryptName: false)', () => {
    /** A cipher that fails the test when anything asks it to decrypt. */
    const noDecrypt = {
      encrypt: cipher.encrypt,
      decrypt: () => {
        throw new Error('the lead name must not be decrypted')
      },
    }
    const window = { fromDay: '2000-01-01', toDay: '2999-12-31' }

    test('a record read for a caller that never shows the name does not decrypt it', async () => {
      const good = await createStay(0)
      const bad = await corruptedStay(1)

      const goodRecord = await getStayRecord(db, noDecrypt, good.id, {
        decryptName: false,
      })
      const badRecord = await getStayRecord(db, noDecrypt, bad, {
        decryptName: false,
      })

      expect(goodRecord).toMatchObject({
        leadName: null,
        leadNameUnreadable: false,
        leadNameStored: true,
      })
      expect(badRecord).toMatchObject({
        leadName: null,
        leadNameUnreadable: false,
        leadNameStored: true,
      })
    })

    test('a listing reads no names and says which stays hold one', async () => {
      const named = await createStay(0)
      const unnamed = await createStay(1, { leadName: null })

      const listed = await listStaysInWindow(db, noDecrypt, window, {
        decryptName: false,
      })

      const records = listed.ok ? listed.value : []
      expect(records.find((r) => r.id === named.id)?.leadNameStored).toBe(true)
      expect(records.find((r) => r.id === unnamed.id)?.leadNameStored).toBe(
        false,
      )
    })

    test('the default still decrypts, flags unreadable names and says a name is stored', async () => {
      const bad = await corruptedStay()
      expect(await getStayRecord(db, cipher, bad)).toMatchObject({
        leadName: null,
        leadNameUnreadable: true,
        leadNameStored: true,
      })
    })

    test('an apply step never overwrites a stored name it could not read', async () => {
      const id = await corruptedStay()
      // The apply reads with the default (decrypting) path; a read for another caller must not change the column.
      await getStayRecord(db, noDecrypt, id, { decryptName: false })
      await applySnapshot(later(0, { leadName: null, numAdult: 2 }, 5))
      expect(await storedName(id)).toBe(GARBAGE)
    })
  })

  test('the retention purge clears the unreadable value', async () => {
    const id = await corruptedStay()

    expect(await purgeStayPersonalData(db, id, new Date())).toBe(true)

    expect(await storedName(id)).toBeNull()
  })
})

describe('getStayRecord and listStaysInWindow', () => {
  test('returns the read model with the derived short id', async () => {
    const { id } = await createStay()
    const record = await getStayRecord(db, cipher, id)
    expect(record).toMatchObject({
      id,
      shortId: FIRST_BOOKING.toString(36),
      leadName: 'Ivana Petrova',
      leftEarlyOn: null,
      estiPriceOverride: null,
      fallbackShownAt: null,
      purgedAt: null,
    })
  })

  test('is null for an unknown id', async () => {
    expect(await getStayRecord(db, cipher, 'missing')).toBeNull()
  })

  test('lists the stays overlapping a window, oldest arrival first', async () => {
    await createStay(0, { arrival: '2027-01-10', departure: '2027-01-12' })
    await createStay(1, { arrival: '2027-01-05', departure: '2027-01-10' })
    await createStay(2, { arrival: '2027-01-13', departure: '2027-01-15' })
    await createStay(3, { arrival: '2027-02-01', departure: '2027-02-03' })

    const result = await listStaysInWindow(db, cipher, {
      fromDay: '2027-01-10',
      toDay: '2027-01-12',
    })

    expect(result.ok && result.value.map((s) => s.beds24BookingId)).toEqual([
      FIRST_BOOKING + 1,
      FIRST_BOOKING,
    ])
  })

  test('refuses a window that is not calendar days or runs backwards', async () => {
    expect(
      await listStaysInWindow(db, cipher, {
        fromDay: 'x',
        toDay: '2027-01-01',
      }),
    ).toEqual({ ok: false, error: 'invalid_window' })
    expect(
      await listStaysInWindow(db, cipher, {
        fromDay: '2027-01-02',
        toDay: '2027-01-01',
      }),
    ).toEqual({ ok: false, error: 'invalid_window' })
  })
})

describe('owner actions', () => {
  test('markNoShow records the owner as the source and keeps the first time', async () => {
    const { id } = await createStay()
    const first = new Date('2027-01-11T08:00:00Z')
    expect(await markNoShow(db, id, first)).toEqual({
      ok: true,
      value: undefined,
    })
    await markNoShow(db, id, new Date('2027-01-12T08:00:00Z'))
    const record = await getStayRecord(db, cipher, id)
    expect(record).toMatchObject({ noShowAt: first, noShowBy: 'owner' })
  })

  test('markNoShow takes over a Beds24 mark, so a later Beds24 clear keeps it', async () => {
    const { id } = await createStay(0, { subStatus: 'noShow' })
    await markNoShow(db, id, new Date('2027-01-12T08:00:00Z'))
    expect((await getStayRecord(db, cipher, id))?.noShowBy).toBe('owner')
  })

  test('clearOwnerNoShow clears only the owner mark', async () => {
    const owner = await createStay(0)
    await markNoShow(db, owner.id, new Date('2027-01-11T08:00:00Z'))
    const beds24 = await createStay(1, { subStatus: 'noShow' })

    expect(await clearOwnerNoShow(db, owner.id)).toEqual({
      ok: true,
      value: undefined,
    })
    expect(await clearOwnerNoShow(db, beds24.id)).toEqual({
      ok: false,
      error: 'not_owner_mark',
    })
    expect(await getStayRecord(db, cipher, owner.id)).toMatchObject({
      noShowAt: null,
      noShowBy: null,
    })
    expect((await getStayRecord(db, cipher, beds24.id))?.noShowBy).toBe(
      'beds24',
    )
  })

  test('actions on an unknown stay say not_found', async () => {
    expect(await markNoShow(db, 'missing', now())).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await clearOwnerNoShow(db, 'missing')).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await markLeftEarly(db, 'missing', '2027-01-11')).toEqual({
      ok: false,
      error: 'not_found',
    })
  })

  test('markLeftEarly stores a day inside the stay, clearLeftEarly removes it', async () => {
    const { id } = await createStay()
    expect(await markLeftEarly(db, id, '2027-01-11')).toEqual({
      ok: true,
      value: undefined,
    })
    expect((await getStayRecord(db, cipher, id))?.leftEarlyOn).toBe(
      '2027-01-11',
    )
    await clearLeftEarly(db, id)
    expect((await getStayRecord(db, cipher, id))?.leftEarlyOn).toBeNull()
  })

  test.each([
    ['not a day', '11/01/2027'],
    ['before arrival', '2027-01-09'],
    ['after departure', '2027-01-13'],
  ])('markLeftEarly refuses a day that is %s', async (_name, day) => {
    const { id } = await createStay()
    expect(await markLeftEarly(db, id, day)).toEqual({
      ok: false,
      error: 'invalid_day',
    })
    expect((await getStayRecord(db, cipher, id))?.leftEarlyOn).toBeNull()
  })

  test('setTimeOverride stores the instants and flags the override', async () => {
    const { id } = await createStay()
    const checkOutAt = new Date('2027-01-12T15:00:00Z')
    expect(
      await setTimeOverride(db, id, { checkInAt: null, checkOutAt }),
    ).toEqual({
      ok: true,
      value: undefined,
    })
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      timesOverridden: true,
      checkOutAt,
    })
  })

  test.each([
    ['both empty', null, null],
    [
      'check-out before check-in',
      new Date('2027-01-12T10:00:00Z'),
      new Date('2027-01-10T10:00:00Z'),
    ],
    ['an invalid date', new Date('nope'), null],
  ])('setTimeOverride refuses %s', async (_name, checkInAt, checkOutAt) => {
    const { id } = await createStay()
    expect(await setTimeOverride(db, id, { checkInAt, checkOutAt })).toEqual({
      ok: false,
      error: 'invalid_times',
    })
    expect((await getStayRecord(db, cipher, id))?.timesOverridden).toBe(false)
  })

  test('clearTimeOverride goes back to the settings times on the booked days', async () => {
    const { id, facts } = await createStay()
    await setTimeOverride(db, id, {
      checkInAt: new Date('2027-01-10T08:00:00Z'),
      checkOutAt: new Date('2027-01-12T15:00:00Z'),
    })

    const result = await clearTimeOverride(db, id, {
      checkInTime: '15:00',
      checkOutTime: '11:00',
    })

    expect(result).toEqual({ ok: true, value: undefined })
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      timesOverridden: false,
      checkInAt: facts.checkInAt,
      checkOutAt: facts.checkOutAt,
    })
  })

  test('clearTimeOverride with times not set stores empty times', async () => {
    const { id } = await createStay()
    await clearTimeOverride(db, id, { checkInTime: null, checkOutTime: null })
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      checkInAt: null,
      checkOutAt: null,
    })
  })

  test('setLinkItemId stores and clears the Beds24 info item id', async () => {
    const { id } = await createStay()
    expect(await setLinkItemId(db, id, 555)).toEqual({
      ok: true,
      value: undefined,
    })
    expect((await getStayRecord(db, cipher, id))?.beds24LinkItemId).toBe(555)
    await setLinkItemId(db, id, null)
    expect((await getStayRecord(db, cipher, id))?.beds24LinkItemId).toBeNull()
    expect(await setLinkItemId(db, id, 0)).toEqual({
      ok: false,
      error: 'invalid_item_id',
    })
  })
})

describe('markFallbackShown', () => {
  const SHOWN_AT = new Date('2027-01-01T18:00:00.000Z')

  test('sets fallback_shown_at once and says whether it changed', async () => {
    const { id } = await createStay(0)

    const first = await markFallbackShown(db, id, SHOWN_AT)
    const again = await markFallbackShown(db, id, new Date())

    expect([first, again]).toEqual([true, false])
    expect((await getStayRecord(db, cipher, id))?.fallbackShownAt).toEqual(
      SHOWN_AT,
    )
  })

  test('false for an unknown stay', async () => {
    expect(
      await markFallbackShown(
        db,
        '01a00000-0000-7000-8000-000000000000',
        SHOWN_AT,
      ),
    ).toBe(false)
  })
})

describe('purgeBeds24EventsBefore', () => {
  test('deletes events received before the cutoff and keeps the rest', async () => {
    await createStay(0)
    await createStay(1)
    await db.execute(
      sql`update beds24_event set received_at = '2026-10-01T00:00:00Z' where booking_id = ${FIRST_BOOKING}`,
    )

    const deleted = await purgeBeds24EventsBefore(
      db,
      new Date('2026-11-01T00:00:00Z'),
    )

    expect(deleted).toBe(1)
    expect(await eventsOf(FIRST_BOOKING)).toEqual([])
    expect(await eventsOf(FIRST_BOOKING + 1)).toHaveLength(1)
  })
})

describe('purgeStayPersonalData', () => {
  const PURGED_AT = new Date('2029-01-13T01:30:00.000Z')

  test('clears the lead name and sets purged_at once; the stay itself stays readable', async () => {
    const { id } = await createStay(0, { leadName: 'Мария Тестова' })

    const first = await purgeStayPersonalData(db, id, PURGED_AT)
    const again = await purgeStayPersonalData(db, id, new Date())

    expect([first, again]).toEqual([true, false])
    const row = (await db.select().from(stay).where(eq(stay.id, id))).at(0)
    expect(row?.leadNameEnc).toBeNull()
    expect(row?.purgedAt).toEqual(PURGED_AT)
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      leadName: null,
      purgedAt: PURGED_AT,
      status: 'confirmed',
    })
  })

  test('a lead name written again after the purge is cleared, keeping the first purged_at', async () => {
    const { id } = await createStay(0, { leadName: 'Мария Тестова' })
    await purgeStayPersonalData(db, id, PURGED_AT)
    await db
      .update(stay)
      .set({
        leadNameEnc: cipher.encrypt(
          { table: 'stay', column: 'lead_name_enc', rowId: id },
          'Мария',
        ),
      })
      .where(eq(stay.id, id))

    expect(await purgeStayPersonalData(db, id, new Date())).toBe(true)
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      leadName: null,
      purgedAt: PURGED_AT,
    })
  })

  test('false for an unknown stay', async () => {
    expect(
      await purgeStayPersonalData(
        db,
        '01a00000-0000-7000-8000-000000000000',
        PURGED_AT,
      ),
    ).toBe(false)
  })
})
