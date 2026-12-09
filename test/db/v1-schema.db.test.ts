// The v1 schema (docs/data-model.md): every CHECK, the status and column rules, the seeded apartments, updated_at and
// integration_state, tested against the real migrations. The unique indexes are in v1-schema-uniqueness.db.test.ts and
// the foreign keys and the audit log in v1-schema-references.db.test.ts.
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { accessGrant } from '#/modules/access/schema'
import { alert } from '#/modules/alerts/schema'
import { auditLog } from '#/modules/audit/schema'
import { checkIn, guest } from '#/modules/check-in/schema'
import { guestLink } from '#/modules/guest-links/schema'
import { registration, registrationBatch } from '#/modules/registration/schema'
import { setting } from '#/modules/settings/schema'
import { apartment, stay } from '#/modules/stays/schema'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { integrationState } from '#/platform/db/schema'
import {
  db,
  A10_ID,
  CHECK_VIOLATION,
  UNIQUE_VIOLATION,
  pgCode,
  makeStay,
  makeAccessPoint,
  grantValues,
  linkValues,
  seedOneOfEach,
  BAD_VALUES,
} from './v1-schema.test-support'

// Everything except the seeded apartments goes after each test.
afterEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await db.$client.end()
})

describe('CHECK constraints', () => {
  test.each(BAD_VALUES)('%s.%s refuses %s', async (table, column, value) => {
    await seedOneOfEach()
    const code = await pgCode(
      db.execute(
        sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = ${value}`,
      ),
    )
    expect(code).toBe(CHECK_VIOLATION)
  })

  test('audit_log.actor refuses an unknown actor', async () => {
    const code = await pgCode(
      db
        .insert(auditLog)
        .values({ id: randomUUID(), actor: 'robot', action: 'x' }),
    )
    expect(code).toBe(CHECK_VIOLATION)
  })

  test('every listed value of a column is accepted', async () => {
    await seedOneOfEach()
    for (const status of ['pending', 'confirmed', 'cancelled']) {
      await db.update(stay).set({ status })
    }
    await db.update(alert).set({ repeats: 0 })
    await expect(db.update(alert).set({ repeats: 2 })).resolves.toBeDefined()
  })
})

describe('new snapshot and source columns', () => {
  test('registration keeps the reported snapshot and the new alert kinds are accepted', async () => {
    await seedOneOfEach()
    await db.update(registration).set({
      arrivalOn: '2027-01-08',
      departureOn: '2027-01-12',
      checkInAt: new Date('2027-01-08T12:00:00Z'),
      checkOutAt: new Date('2027-01-12T09:00:00Z'),
      room: 'A10',
      avgNightPrice: '45.50',
      voidReason: 'values_changed',
    })
    const [row] = await db.select().from(registration)
    expect(row).toMatchObject({
      arrivalOn: '2027-01-08',
      departureOn: '2027-01-12',
      room: 'A10',
      avgNightPrice: '45.50',
    })
    for (const kind of [
      'times_not_set',
      'window_invalid',
      'pin_unavailable',
      'device_missing',
      'code_chat_failed',
      'booking_ignored',
      'link_missing',
      'no_access_point',
      'door_codes_paused',
    ]) {
      await db.update(alert).set({ kind })
    }
    // An ignored Beds24 booking is about the booking itself (there is no stay row).
    await db.update(alert).set({ subjectType: 'booking' })
  })

  test('stay.no_show_by accepts beds24 and owner', async () => {
    await seedOneOfEach()
    for (const noShowBy of ['beds24', 'owner']) {
      await db.update(stay).set({ noShowAt: new Date(), noShowBy })
    }
    const [row] = await db.select().from(stay)
    expect(row.noShowBy).toBe('owner')
  })
})

describe('status and column rules', () => {
  test('a stay cannot depart before it arrives', async () => {
    const stayId = await makeStay()
    expect(
      await pgCode(
        db
          .update(stay)
          .set({ arrivalOn: '2027-01-13' })
          .where(eq(stay.id, stayId)),
      ),
    ).toBe(CHECK_VIOLATION)
  })

  test('an access grant window must not end before it starts; an empty one (older rows) stays writable', async () => {
    const stayId = await makeStay()
    const pointId = await makeAccessPoint()
    const values = grantValues(stayId, pointId)
    const before = new Date(values.startsAt.getTime() - 60_000)
    expect(
      await pgCode(
        db.insert(accessGrant).values({ ...values, endsAt: before }),
      ),
    ).toBe(CHECK_VIOLATION)
    // The reconciler could store a start rounded up to the end; such a row must still take its later updates.
    await db.insert(accessGrant).values({ ...values, endsAt: values.startsAt })
    const updated = await db
      .update(accessGrant)
      .set({ status: 'expired' })
      .where(eq(accessGrant.id, values.id))
      .returning({ id: accessGrant.id })
    expect(updated).toHaveLength(1)
  })

  test('a guest link has a revoke reason exactly when it is revoked', async () => {
    const stayId = await makeStay()
    const at = new Date('2027-01-05T00:00:00Z')
    expect(
      await pgCode(
        db.insert(guestLink).values({ ...linkValues(stayId), revokedAt: at }),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await pgCode(
        db
          .insert(guestLink)
          .values({ ...linkValues(stayId), revokeReason: 'rotated' }),
      ),
    ).toBe(CHECK_VIOLATION)
    await db
      .insert(guestLink)
      .values({ ...linkValues(stayId), revokedAt: at, revokeReason: 'rotated' })
  })

  test('a completed check-in says when it was completed', async () => {
    const stayId = await makeStay()
    expect(
      await pgCode(
        db
          .insert(checkIn)
          .values({ id: randomUUID(), stayId, status: 'completed' }),
      ),
    ).toBe(CHECK_VIOLATION)
    await db.insert(checkIn).values({
      id: randomUUID(),
      stayId,
      status: 'completed',
      completedAt: new Date('2027-01-09T10:00:00Z'),
    })
  })

  describe('registration rows', () => {
    async function rowValues() {
      const stayId = await makeStay()
      const checkInId = randomUUID()
      const guestId = randomUUID()
      await db.insert(checkIn).values({ id: checkInId, stayId })
      await db.insert(guest).values({
        id: guestId,
        stayId,
        checkInId,
        position: 1,
        entryMethod: 'typed',
      })
      const batchId = randomUUID()
      await db.insert(registrationBatch).values({
        id: batchId,
        apartmentId: A10_ID,
        placeUin: 'x',
        rowCount: 1,
      })
      return {
        batchId,
        values: {
          id: randomUUID(),
          stayId,
          guestId,
          apartmentId: A10_ID,
          placeUin: 'x',
          registerUin: 'y',
          action: 'NEW',
        },
      }
    }

    test('a voided row says why', async () => {
      const { values } = await rowValues()
      expect(
        await pgCode(
          db.insert(registration).values({ ...values, status: 'void' }),
        ),
      ).toBe(CHECK_VIOLATION)
      await db
        .insert(registration)
        .values({ ...values, status: 'void', voidReason: 'values_changed' })
    })

    test('an exported or submitted row belongs to a batch, a row done in the portal does not', async () => {
      const { values, batchId } = await rowValues()
      for (const status of ['exported', 'submitted']) {
        expect(
          await pgCode(
            db
              .insert(registration)
              .values({ ...values, id: randomUUID(), status }),
          ),
        ).toBe(CHECK_VIOLATION)
      }
      await db
        .insert(registration)
        .values({ ...values, id: randomUUID(), status: 'exported', batchId })
      await db.insert(registration).values({
        ...values,
        id: randomUUID(),
        action: 'UPD',
        status: 'done_in_portal',
      })
    })
  })
})

describe('seeded apartments', () => {
  // The default night price is not a fixed fact: the owner edits it in Settings, and the ЕСТИ DB tests that run
  // earlier in the same database set it.
  test('A10 and A11 are there with their fixed facts', async () => {
    const rows = await db.select().from(apartment).orderBy(apartment.sortOrder)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      id: A10_ID,
      code: 'A10',
      beds24RoomId: 761494,
      floor: 3,
      estiPlaceUin: 'СФ-3РФ-1Ц9-А0',
      sortOrder: 10,
    })
    expect(rows[1]).toMatchObject({
      code: 'A11',
      beds24RoomId: 761495,
      floor: 3,
      estiPlaceUin: 'СФ-3РШ-1Ц9-А0',
      sortOrder: 20,
    })
  })

  test('the third character of each place id is the digit 3, not the letter З', async () => {
    const rows = await db.select().from(apartment)
    for (const row of rows) expect(row.estiPlaceUin?.[3]).toBe('3')
  })
})

describe('updated_at', () => {
  test('changes on an update made through Drizzle', async () => {
    await db
      .insert(setting)
      .values({ key: 'stay.check_in_time', value: '15:00' })
    const [before] = await db.select().from(setting)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await db
      .update(setting)
      .set({ value: '16:00' })
      .where(eq(setting.key, 'stay.check_in_time'))
    const [after] = await db.select().from(setting)
    expect(after.value).toBe('16:00')
    expect(after.updatedAt.getTime()).toBeGreaterThan(
      before.updatedAt.getTime(),
    )
    expect(after.createdAt.getTime()).toBe(before.createdAt.getTime())
  })

  test('also works on a table with a foreign key (stay)', async () => {
    const stayId = await makeStay()
    const [before] = await db.select().from(stay)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await db
      .update(stay)
      .set({ status: 'cancelled' })
      .where(eq(stay.id, stayId))
    const [after] = await db.select().from(stay)
    expect(after.updatedAt.getTime()).toBeGreaterThan(
      before.updatedAt.getTime(),
    )
  })
})

describe('integration_state', () => {
  test('keeps a plain value and an encrypted one under natural text keys', async () => {
    await db.insert(integrationState).values([
      { key: 'beds24.pull_cursor', value: { at: '2027-01-01T00:00:00Z' } },
      { key: 'beds24.token', valueEnc: 'v1.iv.cipher', expiresAt: new Date() },
    ])
    expect(await db.select().from(integrationState)).toHaveLength(2)
    expect(
      await pgCode(db.insert(integrationState).values({ key: 'beds24.token' })),
    ).toBe(UNIQUE_VIOLATION)
  })
})
