// The v1 schema (docs/data-model.md): every CHECK, the partial unique indexes, the foreign keys, the append-only
// audit log and the seeded apartments, tested against the real migrations.
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import { accessGrant, accessPoint } from '#/modules/access/schema'
import { alert } from '#/modules/alerts/schema'
import { auditLog } from '#/modules/audit/schema'
import { checkIn, guest } from '#/modules/check-in/schema'
import { guestLink } from '#/modules/guest-links/schema'
import { guide, guideBlock } from '#/modules/guides/schema'
import { media } from '#/modules/media/schema'
import { problemReport } from '#/modules/problems/schema'
import { registration, registrationBatch } from '#/modules/registration/schema'
import { setting } from '#/modules/settings/schema'
import { apartment, beds24Event, stay } from '#/modules/stays/schema'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { integrationState } from '#/platform/db/schema'

const db = drizzle(inject('databaseUrl'))
const A10_ID = '019b0000-0000-7000-8000-000000000a10'

const CHECK_VIOLATION = '23514'
const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'
const RESTRICT_VIOLATION = '23001'
/**
 * A delete refused by an ON DELETE RESTRICT foreign key: Postgres 18 (CI, Railway) reports restrict_violation,
 * Postgres 17 and earlier foreign_key_violation.
 */
const RESTRICT_REFUSALS = [FOREIGN_KEY_VIOLATION, RESTRICT_VIOLATION]

// Everything except the seeded apartments goes after each test.
afterEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await db.$client.end()
})

// The Postgres error code of a failed statement, or null when it did not fail.
async function pgCode(run: Promise<unknown>): Promise<string | null> {
  try {
    await run
    return null
  } catch (error) {
    let current: unknown = error
    while (current instanceof Error) {
      const code = (current as { code?: unknown }).code
      if (typeof code === 'string') return code
      current = current.cause
    }
    throw error
  }
}

let bookingCounter = 1000

async function makeStay(): Promise<string> {
  const id = randomUUID()
  await db.insert(stay).values({
    id,
    beds24BookingId: bookingCounter++,
    beds24RoomId: 761494,
    apartmentId: A10_ID,
    status: 'confirmed',
    beds24Status: 'confirmed',
    beds24ModifiedAt: new Date('2027-01-01T00:00:00Z'),
    lastSyncedAt: new Date('2027-01-01T00:00:00Z'),
    channel: 'airbnb',
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-12',
  })
  return id
}

async function makeAccessPoint(): Promise<string> {
  const id = randomUUID()
  await db.insert(accessPoint).values({
    id,
    apartmentId: A10_ID,
    name: 'A10 door',
    kind: 'apartment_door',
    method: 'provider_code',
    provider: 'switchbot',
  })
  return id
}

function grantValues(
  stayId: string,
  accessPointId: string,
  status = 'planned',
) {
  return {
    id: randomUUID(),
    stayId,
    accessPointId,
    apartmentId: A10_ID,
    providerKeyName: `key-${randomUUID()}`,
    startsAt: new Date('2027-01-08T12:00:00Z'),
    endsAt: new Date('2027-01-12T10:00:00Z'),
    status,
  }
}

function linkValues(stayId: string) {
  return {
    id: randomUUID(),
    stayId,
    tokenHash: randomUUID(),
    expiresAt: new Date('2027-01-14T21:59:00Z'),
  }
}

// One valid row per table, so a test can break exactly one column.
async function seedOneOfEach() {
  const stayId = await makeStay()
  const accessPointId = await makeAccessPoint()
  const checkInId = randomUUID()
  const guestId = randomUUID()
  const batchId = randomUUID()
  const guideId = randomUUID()
  await db.insert(guestLink).values(linkValues(stayId))
  await db.insert(checkIn).values({ id: checkInId, stayId })
  await db.insert(guest).values({
    id: guestId,
    stayId,
    checkInId,
    position: 1,
    isLead: true,
    entryMethod: 'typed',
  })
  await db.insert(registrationBatch).values({
    id: batchId,
    apartmentId: A10_ID,
    placeUin: 'x',
    rowCount: 1,
  })
  await db.insert(registration).values({
    id: randomUUID(),
    stayId,
    guestId,
    apartmentId: A10_ID,
    placeUin: 'x',
    registerUin: 'y',
    action: 'NEW',
  })
  await db.insert(accessGrant).values(grantValues(stayId, accessPointId))
  await db.insert(guide).values({
    id: guideId,
    slug: 'wifi',
    title: { en: 'Wi-Fi', bg: 'Wi-Fi' },
    category: 'apartment',
  })
  await db.insert(guideBlock).values({
    id: randomUUID(),
    guideId,
    type: 'text',
    content: {},
  })
  await db.insert(media).values({
    id: randomUUID(),
    objectKey: randomUUID(),
    kind: 'image',
    purpose: 'guide',
    contentType: 'image/jpeg',
    bytes: 10,
  })
  await db.insert(problemReport).values({
    id: randomUUID(),
    stayId,
    clientId: randomUUID(),
    category: 'other',
  })
  await db.insert(alert).values({
    id: randomUUID(),
    kind: 'code_unconfirmed',
    severity: 'urgent',
    dedupeKey: 'k',
    title: 't',
    body: 'b',
  })
  await db.insert(beds24Event).values({
    id: randomUUID(),
    bookingId: 1,
    modifiedAt: new Date(),
    source: 'webhook',
    outcome: 'applied',
  })
}

// [table, column, a value the CHECK must refuse]
const BAD_VALUES: [string, string, string | number][] = [
  ['stay', 'status', 'booked'],
  ['stay', 'channel', 'expedia'],
  ['guest_link', 'revoke_reason', 'expired'],
  ['beds24_event', 'source', 'email'],
  ['beds24_event', 'outcome', 'failed'],
  ['check_in', 'status', 'done'],
  ['check_in', 'completed_by', 'system'],
  ['guest', 'citizenship_group', 'eu'],
  ['guest', 'entry_method', 'photo'],
  ['guest', 'status', 'submitted'],
  ['registration', 'action', 'NEWS'],
  ['registration', 'status', 'done'],
  ['registration_batch', 'channel', 'email'],
  ['access_point', 'kind', 'window'],
  ['access_point', 'method', 'magic'],
  ['access_point', 'provider', 'nuki'],
  ['access_point', 'role', 'backup'],
  ['access_point', 'show_from', 'never'],
  ['access_grant', 'status', 'live'],
  ['access_grant', 'revoke_reason', 'bored'],
  ['guide', 'category', 'pool'],
  ['guide', 'visibility', 'never'],
  ['guide', 'status', 'archived'],
  ['guide_block', 'type', 'video_wall'],
  ['media', 'kind', 'audio'],
  ['media', 'purpose', 'avatar'],
  ['problem_report', 'status', 'closed'],
  ['alert', 'severity', 'critical'],
  ['alert', 'kind', 'made_up'],
  ['alert', 'subject_type', 'user'],
  ['problem_report', 'category', 'noise'],
  ['registration', 'void_reason', 'because'],
  ['stay', 'beds24_status', 'booked'],
  ['stay', 'no_show_by', 'guest'],
  ['check_in', 'locale', 'de'],
  ['alert', 'repeats', 3],
  ['alert', 'repeats', -1],
]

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

describe('partial unique indexes', () => {
  test('a second active guest link for a stay is refused', async () => {
    const stayId = await makeStay()
    await db.insert(guestLink).values(linkValues(stayId))
    const code = await pgCode(db.insert(guestLink).values(linkValues(stayId)))
    expect(code).toBe(UNIQUE_VIOLATION)
  })

  test('a new link is allowed once the first one is revoked, and old ones pile up', async () => {
    const stayId = await makeStay()
    await db.insert(guestLink).values(linkValues(stayId))
    await db
      .update(guestLink)
      .set({ revokedAt: new Date(), revokeReason: 'rotated' })
    await db.insert(guestLink).values(linkValues(stayId))
    await db
      .update(guestLink)
      .set({ revokedAt: new Date(), revokeReason: 'rotated' })
    await db.insert(guestLink).values(linkValues(stayId))
    const rows = await db.select().from(guestLink)
    expect(rows).toHaveLength(3)
  })

  test('two stays can each have an active link', async () => {
    await db.insert(guestLink).values(linkValues(await makeStay()))
    await expect(
      db.insert(guestLink).values(linkValues(await makeStay())),
    ).resolves.toBeDefined()
  })

  test('the link token hash is unique', async () => {
    const first = linkValues(await makeStay())
    await db.insert(guestLink).values(first)
    const code = await pgCode(
      db.insert(guestLink).values({
        ...linkValues(await makeStay()),
        tokenHash: first.tokenHash,
      }),
    )
    expect(code).toBe(UNIQUE_VIOLATION)
  })

  test('a second live grant for the same stay and access point is refused', async () => {
    const stayId = await makeStay()
    const pointId = await makeAccessPoint()
    await db
      .insert(accessGrant)
      .values(grantValues(stayId, pointId, 'confirmed'))
    for (const status of ['planned', 'creating', 'confirmed']) {
      const code = await pgCode(
        db.insert(accessGrant).values(grantValues(stayId, pointId, status)),
      )
      expect(code, status).toBe(UNIQUE_VIOLATION)
    }
  })

  test('a held grant does not block its replacement', async () => {
    const stayId = await makeStay()
    const pointId = await makeAccessPoint()
    await db.insert(accessGrant).values({
      ...grantValues(stayId, pointId, 'confirmed'),
      revokeHeld: true,
    })
    await expect(
      db.insert(accessGrant).values(grantValues(stayId, pointId, 'planned')),
    ).resolves.toBeDefined()
  })

  test.each([
    'revoking',
    'revoked',
    'revoke_unverified',
    'expired',
    'failed',
    'cancelled',
  ])('a %s grant does not block a new planned grant', async (status) => {
    const stayId = await makeStay()
    const pointId = await makeAccessPoint()
    await db.insert(accessGrant).values(grantValues(stayId, pointId, status))
    await expect(
      db.insert(accessGrant).values(grantValues(stayId, pointId, 'planned')),
    ).resolves.toBeDefined()
  })

  test('another access point or another stay may have its own live grant', async () => {
    const stayId = await makeStay()
    const pointId = await makeAccessPoint()
    await db.insert(accessGrant).values(grantValues(stayId, pointId))
    await db
      .insert(accessGrant)
      .values(grantValues(stayId, await makeAccessPoint()))
    await expect(
      db.insert(accessGrant).values(grantValues(await makeStay(), pointId)),
    ).resolves.toBeDefined()
  })

  test('the provider key name is never reused', async () => {
    const stayId = await makeStay()
    const pointId = await makeAccessPoint()
    const first = grantValues(stayId, pointId, 'revoked')
    await db.insert(accessGrant).values(first)
    const code = await pgCode(
      db.insert(accessGrant).values({
        ...grantValues(stayId, pointId),
        providerKeyName: first.providerKeyName,
      }),
    )
    expect(code).toBe(UNIQUE_VIOLATION)
  })

  test('one open alert per dedupe key; a resolved one frees the key', async () => {
    const make = (dedupeKey: string) => ({
      id: randomUUID(),
      kind: 'code_unconfirmed',
      severity: 'urgent',
      dedupeKey,
      title: 't',
      body: 'b',
    })
    await db.insert(alert).values(make('stay-1'))
    expect(await pgCode(db.insert(alert).values(make('stay-1')))).toBe(
      UNIQUE_VIOLATION,
    )
    await db.insert(alert).values(make('stay-2'))
    await db
      .update(alert)
      .set({ resolvedAt: new Date() })
      .where(eq(alert.dedupeKey, 'stay-1'))
    await db.insert(alert).values(make('stay-1'))
  })
})

describe('guests of a check-in', () => {
  async function checkInOf(): Promise<{ stayId: string; checkInId: string }> {
    const stayId = await makeStay()
    const checkInId = randomUUID()
    await db.insert(checkIn).values({ id: checkInId, stayId })
    return { stayId, checkInId }
  }

  const guestOf = (
    where: { stayId: string; checkInId: string },
    over: Partial<typeof guest.$inferInsert> = {},
  ) => ({
    id: randomUUID(),
    ...where,
    position: 1,
    entryMethod: 'typed',
    ...over,
  })

  test('two guests of a check-in cannot share a position', async () => {
    const where = await checkInOf()
    await db.insert(guest).values(guestOf(where))
    expect(await pgCode(db.insert(guest).values(guestOf(where)))).toBe(
      UNIQUE_VIOLATION,
    )
    await db.insert(guest).values(guestOf(where, { position: 2 }))
    await db.insert(guest).values(guestOf(await checkInOf()))
  })

  test('a check-in has at most one lead among its present guests, and may have none', async () => {
    const where = await checkInOf()
    await db.insert(guest).values(guestOf(where, { position: 1 }))
    await db.insert(guest).values(guestOf(where, { position: 2, isLead: true }))
    expect(
      await pgCode(
        db.insert(guest).values(guestOf(where, { position: 3, isLead: true })),
      ),
    ).toBe(UNIQUE_VIOLATION)
    await db.insert(guest).values(guestOf(await checkInOf(), { isLead: true }))
  })

  test('a purged lead does not count, so the stay can get a new lead', async () => {
    const where = await checkInOf()
    await db.insert(guest).values(
      guestOf(where, {
        position: 1,
        isLead: true,
        purgedAt: new Date('2027-02-01T00:00:00Z'),
      }),
    )
    await db.insert(guest).values(guestOf(where, { position: 2, isLead: true }))
  })

  test('a draft guest may hold crossed own dates while typing: the database has no rule on them', async () => {
    const where = await checkInOf()
    await db.insert(guest).values(guestOf(where, { position: 1 }))
    await db.insert(guest).values(
      guestOf(where, {
        position: 2,
        arrivalOn: '2027-01-12',
        departureOn: '2027-01-10',
      }),
    )
    expect(
      await db.select().from(guest).where(eq(guest.checkInId, where.checkInId)),
    ).toHaveLength(2)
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

describe('plain unique constraints', () => {
  test('beds24_event is unique on (booking_id, modified_at)', async () => {
    const modifiedAt = new Date('2027-01-01T10:00:00Z')
    const make = (bookingId: number, at: Date) => ({
      id: randomUUID(),
      bookingId,
      modifiedAt: at,
      source: 'webhook',
      outcome: 'applied',
    })
    await db.insert(beds24Event).values(make(1, modifiedAt))
    expect(
      await pgCode(db.insert(beds24Event).values(make(1, modifiedAt))),
    ).toBe(UNIQUE_VIOLATION)
    await db.insert(beds24Event).values(make(2, modifiedAt))
    await db
      .insert(beds24Event)
      .values(make(1, new Date('2027-01-01T10:00:01Z')))
  })

  test('stay.beds24_booking_id is unique', async () => {
    await seedOneOfEach()
    const [existing] = await db.select().from(stay)
    const code = await pgCode(
      db.insert(stay).values({ ...existing, id: randomUUID() }),
    )
    expect(code).toBe(UNIQUE_VIOLATION)
  })

  test('check_in.stay_id is unique', async () => {
    const stayId = await makeStay()
    await db.insert(checkIn).values({ id: randomUUID(), stayId })
    expect(
      await pgCode(db.insert(checkIn).values({ id: randomUUID(), stayId })),
    ).toBe(UNIQUE_VIOLATION)
  })

  test('problem_report.client_id is unique (an outbox replay makes no second report)', async () => {
    const stayId = await makeStay()
    const make = () => ({
      id: randomUUID(),
      stayId,
      clientId: 'same',
      category: 'other',
    })
    await db.insert(problemReport).values(make())
    expect(await pgCode(db.insert(problemReport).values(make()))).toBe(
      UNIQUE_VIOLATION,
    )
  })

  test('guide.slug is unique', async () => {
    const make = () => ({
      id: randomUUID(),
      slug: 'wifi',
      title: {},
      category: 'area',
    })
    await db.insert(guide).values(make())
    expect(await pgCode(db.insert(guide).values(make()))).toBe(UNIQUE_VIOLATION)
  })

  test('apartment.code and apartment.beds24_room_id are unique', async () => {
    const base = { name: 'A12', floor: 4, sortOrder: 30 }
    expect(
      await pgCode(
        db
          .insert(apartment)
          .values({ ...base, id: randomUUID(), code: 'A10', beds24RoomId: 1 }),
      ),
    ).toBe(UNIQUE_VIOLATION)
    expect(
      await pgCode(
        db.insert(apartment).values({
          ...base,
          id: randomUUID(),
          code: 'A12',
          beds24RoomId: 761494,
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
  })
})

describe('foreign keys', () => {
  test.each([
    ['stay', 'apartment_id'],
    ['guest_link', 'stay_id'],
    ['check_in', 'stay_id'],
    ['guest', 'check_in_id'],
    ['registration', 'guest_id'],
    ['registration', 'batch_id'],
    ['access_grant', 'access_point_id'],
    ['access_grant', 'replaces_grant_id'],
    ['access_point', 'guide_id'],
    ['guide', 'apartment_id'],
    ['guide_block', 'guide_id'],
    ['problem_report', 'media_id'],
    ['media', 'poster_media_id'],
  ])('%s.%s refuses an id that does not exist', async (table, column) => {
    await seedOneOfEach()
    const code = await pgCode(
      db.execute(
        sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = 'missing'`,
      ),
    )
    expect(code).toBe(FOREIGN_KEY_VIOLATION)
  })

  test('a stay with children cannot be deleted', async () => {
    await seedOneOfEach()
    expect(RESTRICT_REFUSALS).toContain(await pgCode(db.delete(stay)))
  })

  test('an apartment in use cannot be deleted', async () => {
    await makeStay()
    expect(RESTRICT_REFUSALS).toContain(
      await pgCode(db.delete(apartment).where(eq(apartment.id, A10_ID))),
    )
  })

  test('deleting a guide takes its blocks with it', async () => {
    await seedOneOfEach()
    await db.delete(guide)
    expect(await db.select().from(guideBlock)).toHaveLength(0)
  })

  test('deleting a problem photo leaves the report, without the photo', async () => {
    const stayId = await makeStay()
    const mediaId = randomUUID()
    await db.insert(media).values({
      id: mediaId,
      objectKey: randomUUID(),
      kind: 'image',
      purpose: 'problem_report',
      contentType: 'image/jpeg',
      bytes: 10,
    })
    await db.insert(problemReport).values({
      id: randomUUID(),
      stayId,
      clientId: randomUUID(),
      category: 'other',
      mediaId,
    })
    await db.delete(media)
    const [report] = await db.select().from(problemReport)
    expect(report.mediaId).toBeNull()
  })
})

describe('audit_log', () => {
  const row = () => ({ id: randomUUID(), actor: 'system', action: 'test' })

  test('accepts an insert and stamps the time', async () => {
    await db.insert(auditLog).values(row())
    const [saved] = await db.select().from(auditLog)
    expect(saved.at).toBeInstanceOf(Date)
  })

  test('refuses an update', async () => {
    await db.insert(auditLog).values(row())
    expect(await pgCode(db.update(auditLog).set({ action: 'changed' }))).toBe(
      RESTRICT_VIOLATION,
    )
    const [saved] = await db.select().from(auditLog)
    expect(saved.action).toBe('test')
  })

  test('allows a delete (the 2-year purge)', async () => {
    await db.insert(auditLog).values(row())
    await db.delete(auditLog)
    expect(await db.select().from(auditLog)).toHaveLength(0)
  })
})

describe('seeded apartments', () => {
  // The default night price is not a fixed fact: the owner edits it in Settings, and the ЕСТИ DB tests that run
  // earlier in the same database set it (final admin review, lead item b).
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
