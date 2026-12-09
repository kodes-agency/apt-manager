// The access repo against a real Postgres: the loaders the flows use, the access points and the guest page read, the
// shown and chat-sent marks, and the PIN purge.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import {
  hasLiveGrant,
  listAccessPoints,
  listPointNamesByIds,
  loadAccessPointContent,
  loadGrantsForNewCode,
  loadGuestAccessData,
  loadReconcilerGrants,
  markChatSent,
  markGrantShown,
  purgeGrantPinsEndedBefore,
} from './repo'
import {
  db,
  cipher,
  A10_ID,
  A11_ID,
  NOW,
  makeStay,
  makePoint,
  seedGrant,
  grantOf,
  emptyTables,
} from './repo.test-support'

beforeEach(emptyTables)

afterAll(async () => {
  await emptyTables()
  await db.$client.end()
})

describe('loadReconcilerGrants', () => {
  test('loads open grants and recent ones, skips old terminal ones, and all grants of a loaded stay', async () => {
    const stayId = await makeStay()
    const oldStay = await makeStay()
    const forced = await makeStay()
    const pointId = await makePoint()
    const longAgo = new Date('2026-12-01T00:00:00Z')
    const open = await seedGrant(stayId, pointId)
    const sibling = await seedGrant(stayId, pointId, {
      status: 'cancelled',
      endsAt: longAgo,
    })
    const recent = await seedGrant(oldStay, pointId, {
      status: 'expired',
      endsAt: new Date('2027-01-08T00:00:00Z'),
    })
    const old = await seedGrant(oldStay, pointId, {
      status: 'revoked',
      endsAt: longAgo,
    })
    const forcedOld = await seedGrant(forced, pointId, {
      status: 'revoked',
      endsAt: longAgo,
    })

    const without = (await loadReconcilerGrants(db, cipher, { now: NOW })).map(
      (g) => g.id,
    )
    const withForced = (
      await loadReconcilerGrants(db, cipher, { now: NOW, stayIds: [forced] })
    ).map((g) => g.id)

    expect(new Set(without)).toEqual(new Set([open, sibling, recent, old]))
    expect(withForced).toContain(forcedOld)
  })

  test('joins the keypad id from the access point and keeps held grants', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint({ providerDeviceId: 'dev-xyz' })
    const id = await seedGrant(stayId, pointId, { revokeHeld: true })

    expect(await grantOf(id)).toMatchObject({
      deviceId: 'dev-xyz',
      revokeHeld: true,
    })
  })

  test('skips a grant whose access point lost its keypad id', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint({ providerDeviceId: null })
    await seedGrant(stayId, pointId)

    expect(await loadReconcilerGrants(db, cipher, { now: NOW })).toEqual([])
  })
})

describe('loadGrantsForNewCode', () => {
  test('adds the PIN-holding grants of other stays on the same keypad, once', async () => {
    const stayId = await makeStay()
    const neighbour = await makeStay()
    const pointId = await makePoint()
    const otherPoint = await makePoint({
      providerDeviceId: 'dev-a11',
      apartmentId: A11_ID,
    })
    const mine = await seedGrant(stayId, pointId)
    const theirs = await seedGrant(neighbour, pointId, { pin: '111222' })
    await seedGrant(neighbour, pointId, { status: 'revoked' })
    await seedGrant(neighbour, otherPoint, { pin: '333444' })

    const grants = await loadGrantsForNewCode(db, cipher, stayId)

    expect(grants.map((g) => g.id).sort()).toEqual([mine, theirs].sort())
  })

  test('is just the stay grants when the stay has none', async () => {
    expect(await loadGrantsForNewCode(db, cipher, await makeStay())).toEqual([])
  })
})

describe('hasLiveGrant', () => {
  test.each([
    ['planned', false, true],
    ['creating', false, true],
    ['confirmed', false, true],
    ['confirmed', true, false],
    ['revoking', false, false],
    ['failed', false, false],
    ['cancelled', false, false],
  ] as const)('%s (held %s) -> %s', async (status, revokeHeld, expected) => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    await seedGrant(stayId, pointId, { status, revokeHeld })

    expect(await hasLiveGrant(db, stayId, pointId)).toBe(expected)
  })

  test('is false for another stay or another point', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const otherPoint = await makePoint({
      id: newId(),
      providerDeviceId: 'dev-2',
    })
    await seedGrant(stayId, pointId)

    expect(await hasLiveGrant(db, await makeStay(), pointId)).toBe(false)
    expect(await hasLiveGrant(db, stayId, otherPoint)).toBe(false)
  })
})

describe('access points and the guest page read', () => {
  async function seedPoints() {
    const door = await makePoint({ sortOrder: 2 })
    const otherDoor = await makePoint({
      apartmentId: A11_ID,
      providerDeviceId: 'dev-a11',
      name: 'A11 door',
    })
    const lockbox = await makePoint({
      apartmentId: null,
      name: 'Lockbox',
      kind: 'lockbox',
      method: 'static_code',
      provider: null,
      providerDeviceId: null,
      role: 'fallback',
      showFrom: 'arrival_day',
      sortOrder: 1,
      staticCodeEnc: null,
      instructions: { en: 'Behind the gate', bg: 'Зад портата' },
    })
    return { door, otherDoor, lockbox }
  }

  test('lists the points in display order, filtered by apartment with the shared ones', async () => {
    const { door, otherDoor, lockbox } = await seedPoints()

    const all = await listAccessPoints(db)
    const forA10 = await listAccessPoints(db, { apartmentId: A10_ID })
    const sharedOnly = await listAccessPoints(db, { apartmentId: null })

    expect(all.map((p) => p.id)).toHaveLength(3)
    expect(forA10.map((p) => p.id)).toEqual([lockbox, door])
    expect(sharedOnly.map((p) => p.id)).toEqual([lockbox])
    expect(forA10.map((p) => p.id)).not.toContain(otherDoor)
    expect(forA10[1]).toMatchObject({
      providerDeviceId: 'dev-a10',
      role: 'primary',
      active: true,
    })
  })

  test('names the points with these ids, with their apartment, and skips unknown ids', async () => {
    const { otherDoor, lockbox } = await seedPoints()

    const names = await listPointNamesByIds(db, [otherDoor, lockbox, newId()])

    expect([...names.entries()].sort()).toEqual(
      [
        [otherDoor, { id: otherDoor, name: 'A11 door', apartmentId: A11_ID }],
        [lockbox, { id: lockbox, name: 'Lockbox', apartmentId: null }],
      ].sort(),
    )
    expect((await listPointNamesByIds(db, [])).size).toBe(0)
  })

  test('loadGuestAccessData returns the apartment points and the stay grants', async () => {
    const { door } = await seedPoints()
    const stayId = await makeStay()
    const grantId = await seedGrant(stayId, door)

    const data = await loadGuestAccessData(db, cipher, {
      id: stayId,
      apartmentId: A10_ID,
    })

    expect(data.accessPoints).toHaveLength(2)
    expect(data.grants.map((g) => g.id)).toEqual([grantId])
  })

  test('loadAccessPointContent decrypts the static code and reads the instructions', async () => {
    const { lockbox } = await seedPoints()
    const staticCodeEnc = cipher.encrypt(
      { table: 'access_point', column: 'static_code_enc', rowId: lockbox },
      JSON.stringify('4711'),
    )
    await db.execute(
      sql`update access_point set static_code_enc = ${staticCodeEnc} where id = ${lockbox}`,
    )

    const content = await loadAccessPointContent(db, cipher, [lockbox])

    expect(content.get(lockbox)).toEqual({
      name: 'Lockbox',
      label: null,
      staticCode: '4711',
      instructions: { en: 'Behind the gate', bg: 'Зад портата' },
      guideId: null,
    })
    expect(await loadAccessPointContent(db, cipher, [])).toEqual(new Map())
  })

  test('a static code moved to another point reads as null', async () => {
    const { lockbox, door } = await seedPoints()
    const staticCodeEnc = cipher.encrypt(
      { table: 'access_point', column: 'static_code_enc', rowId: door },
      JSON.stringify('4711'),
    )
    await db.execute(
      sql`update access_point set static_code_enc = ${staticCodeEnc} where id = ${lockbox}`,
    )

    const content = await loadAccessPointContent(db, cipher, [lockbox])

    expect(content.get(lockbox)?.staticCode).toBeNull()
  })
})

describe('markGrantShown and markChatSent', () => {
  test('set the time once and report whether they changed anything', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId)
    const later = new Date('2027-01-10T14:00:00Z')

    expect(await markGrantShown(db, id, NOW)).toBe(true)
    expect(await markGrantShown(db, id, later)).toBe(false)
    expect(await markChatSent(db, id, NOW)).toBe(true)
    expect(await markChatSent(db, id, later)).toBe(false)
    expect(await grantOf(id)).toMatchObject({
      firstShownAt: NOW,
      chatSentAt: NOW,
    })
  })
})

describe('purgeGrantPinsEndedBefore', () => {
  test('clears the PIN of grants that ended before the cutoff, and only those', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const old = await seedGrant(stayId, pointId, {
      endsAt: new Date('2027-01-01T09:00:00Z'),
      status: 'expired',
    })
    const recent = await seedGrant(stayId, pointId, {
      endsAt: new Date('2027-01-05T09:00:00Z'),
      status: 'revoked',
    })
    const cutoff = new Date('2027-01-03T00:00:00Z')

    expect(await purgeGrantPinsEndedBefore(db, cutoff)).toBe(1)
    expect(await purgeGrantPinsEndedBefore(db, cutoff)).toBe(0)

    const rows = await db.execute(
      sql`select id, pin_enc from access_grant order by ends_at`,
    )
    expect(rows.rows).toEqual([
      { id: old, pin_enc: null },
      { id: recent, pin_enc: expect.stringMatching(/^v1\./) },
    ])
  })
})
