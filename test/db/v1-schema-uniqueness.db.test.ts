// The v1 schema (docs/data-model.md): the partial unique indexes, the guests of a check-in and the plain unique
// constraints, tested against the real migrations.
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { accessGrant } from '#/modules/access/schema'
import { alert } from '#/modules/alerts/schema'
import { checkIn, guest } from '#/modules/check-in/schema'
import { guestLink } from '#/modules/guest-links/schema'
import { guide } from '#/modules/guides/schema'
import { problemReport } from '#/modules/problems/schema'
import { apartment, beds24Event, stay } from '#/modules/stays/schema'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import {
  db,
  UNIQUE_VIOLATION,
  pgCode,
  makeStay,
  makeAccessPoint,
  grantValues,
  linkValues,
  seedOneOfEach,
} from './v1-schema.test-support'

// Everything except the seeded apartments goes after each test.
afterEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await db.$client.end()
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
