// The access repo against a real Postgres: encryption round trip and AAD binding, the one-live-grant index as a typed
// error, optimistic transitions, ordering inside one transaction, and the loaders the flows use.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import type { DiffAction } from './model/diff'
import type { GrantRules } from './model/grant-state'
import type { Grant } from './model/types'
import {
  applyDiffActions,
  hasLiveGrant,
  insertPlannedGrant,
  listAccessPoints,
  listPointNamesByIds,
  loadAccessPointContent,
  loadGrantsForNewCode,
  loadGrantsForStay,
  loadGuestAccessData,
  loadReconcilerGrants,
  markChatSent,
  markGrantShown,
  purgeGrantPinsEndedBefore,
  transitionGrant,
} from './repo'
import { accessGrant, accessPoint } from './schema'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})
const otherCipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 9) },
})
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const A11_ID = '019b0000-0000-7000-8000-000000000a11'
const RULES: GrantRules = { protectHours: 48, deleteAttempts: 3 }
const NOW = new Date('2027-01-10T12:00:00Z')
const START = new Date('2027-01-10T13:00:00Z')
const END = new Date('2027-01-12T09:00:00Z')
const PIN = '482915'

let bookingCounter = 1000

async function makeStay(): Promise<string> {
  const id = newId()
  bookingCounter += 1
  await db.execute(
    sql`insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, arrival_on, departure_on, beds24_status, beds24_modified_at, last_synced_at)
        values (${id}, ${bookingCounter}, 761494, ${A10_ID}, 'confirmed', '2027-01-10', '2027-01-12', 'confirmed', now(), now())`,
  )
  return id
}

async function makePoint(
  over: Partial<typeof accessPoint.$inferInsert> = {},
): Promise<string> {
  const id = over.id ?? newId()
  await db.insert(accessPoint).values({
    id,
    apartmentId: A10_ID,
    name: 'A10 door',
    kind: 'apartment_door',
    method: 'provider_code',
    provider: 'switchbot',
    providerDeviceId: 'dev-a10',
    ...over,
  })
  return id
}

interface SeedOver {
  readonly status?: Grant['status']
  readonly revokeHeld?: boolean
  readonly keyName?: string
  readonly endsAt?: Date
  readonly firstShownAt?: Date | null
  readonly pin?: string
  readonly attempts?: number
}

async function seedGrant(
  stayId: string,
  pointId: string,
  over: SeedOver = {},
): Promise<string> {
  const id = newId()
  const endsAt = over.endsAt ?? END
  // A grant that ended before the usual window starts gets an earlier window: ends_at must be after starts_at.
  const startsAt =
    endsAt > START ? START : new Date(endsAt.getTime() - 3_600_000)
  await db.insert(accessGrant).values({
    id,
    stayId,
    accessPointId: pointId,
    apartmentId: A10_ID,
    providerKeyName: over.keyName ?? `aptm-t-${id.slice(-8)}-1`,
    pinEnc: cipher.encrypt(
      { table: 'access_grant', column: 'pin_enc', rowId: id },
      JSON.stringify(over.pin ?? PIN),
    ),
    startsAt,
    endsAt,
    status: over.status ?? 'confirmed',
    revokeHeld: over.revokeHeld ?? false,
    firstShownAt: over.firstShownAt ?? null,
    attempts: over.attempts ?? 1,
    lastAttemptAt: NOW,
  })
  return id
}

async function grantOf(id: string): Promise<Grant> {
  const grants = await loadReconcilerGrants(db, cipher, { now: NOW })
  const grant = grants.find((g) => g.id === id)
  if (!grant) throw new Error('grant not loaded')
  return grant
}

function newGrant(stayId: string, pointId: string, keyName: string) {
  return {
    id: newId(),
    stayId,
    accessPointId: pointId,
    apartmentId: A10_ID,
    deviceId: 'dev-a10',
    replacesGrantId: null,
    providerKeyName: keyName,
    pin: PIN,
    startsAt: START,
    endsAt: END,
  }
}

async function emptyTables() {
  await resetDatabase(db)
}

beforeEach(emptyTables)

afterAll(async () => {
  await emptyTables()
  await db.$client.end()
})

describe('insertPlannedGrant', () => {
  test('stores the PIN encrypted and returns the grant with the PIN', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const input = newGrant(stayId, pointId, 'aptm-t-k1-1')

    const result = await insertPlannedGrant(db, cipher, input)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toMatchObject({
      id: input.id,
      status: 'planned',
      pin: PIN,
      deviceId: 'dev-a10',
      revokeHeld: false,
      attempts: 0,
    })
    const stored = await db.execute(
      sql`select pin_enc from access_grant where id = ${input.id}`,
    )
    const pinEnc = String(stored.rows[0]?.pin_enc)
    expect(pinEnc).not.toContain(PIN)
    expect(pinEnc.startsWith('v1.')).toBe(true)
  })

  test('refuses a second live grant for the stay and point, and the transaction stays usable', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    await insertPlannedGrant(
      db,
      cipher,
      newGrant(stayId, pointId, 'aptm-t-k2-1'),
    )

    const outcome = await db.transaction(async (tx) => {
      const second = newGrant(stayId, pointId, 'aptm-t-k2-2')
      const result = await insertPlannedGrant(tx, cipher, second)
      const stillWorks = await tx.execute(sql`select 1 as one`)
      return { result, stillWorks: stillWorks.rows.length }
    })

    expect(outcome.result).toEqual({
      ok: false,
      error: { kind: 'live_grant_exists', grantId: expect.any(String) },
    })
    expect(outcome.stillWorks).toBe(1)
  })

  test('allows a new grant while the old one is held, revoking or cancelled', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    await seedGrant(stayId, pointId, { revokeHeld: true })
    await seedGrant(stayId, pointId, { status: 'revoking' })
    await seedGrant(stayId, pointId, { status: 'cancelled' })

    const result = await insertPlannedGrant(
      db,
      cipher,
      newGrant(stayId, pointId, 'aptm-t-k3-9'),
    )

    expect(result.ok).toBe(true)
  })

  test('refuses a reused key name', async () => {
    const stayId = await makeStay()
    const otherStay = await makeStay()
    const pointId = await makePoint()
    await seedGrant(stayId, pointId, { keyName: 'aptm-t-dup-1' })

    const result = await insertPlannedGrant(
      db,
      cipher,
      newGrant(otherStay, pointId, 'aptm-t-dup-1'),
    )

    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'key_name_taken' },
    })
  })

  test('rejects a PIN that is not digits before touching the database', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()

    await expect(
      insertPlannedGrant(db, cipher, {
        ...newGrant(stayId, pointId, 'aptm-t-bad-1'),
        pin: 'abc',
      }),
    ).rejects.toThrow(/access_grant\.pin_enc/)
  })
})

describe('reading PINs', () => {
  test('decrypts with the row id as the AAD', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, { pin: '135792' })

    expect((await grantOf(id)).pin).toBe('135792')
  })

  test('a PIN copied from another grant row reads as null', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const a = await seedGrant(stayId, pointId, { status: 'revoking' })
    const b = await seedGrant(stayId, pointId)
    await db.execute(
      sql`update access_grant set pin_enc = (select pin_enc from access_grant where id = ${a}) where id = ${b}`,
    )

    expect((await grantOf(b)).pin).toBeNull()
    expect((await grantOf(a)).pin).toBe(PIN)
  })

  test('a PIN written with another key reads as null; an emptied one too', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId)
    const gone = await seedGrant(stayId, pointId, { status: 'revoking' })
    await db.execute(
      sql`update access_grant set pin_enc = null where id = ${gone}`,
    )

    const grants = await loadGrantsForStay(db, otherCipher, stayId)

    expect(grants.find((g) => g.id === id)?.pin).toBeNull()
    expect(grants.find((g) => g.id === gone)?.pin).toBeNull()
  })

  test('lastError is only ever a provider error kind', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId)
    await db.execute(
      sql`update access_grant set last_error = 'pin 482915 rejected' where id = ${id}`,
    )

    expect((await grantOf(id)).lastError).toBe('unknown')
  })
})

describe('transitionGrant', () => {
  test('saves the new state and returns the grant', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, {
      status: 'planned',
      attempts: 0,
    })
    const grant = await grantOf(id)

    const result = await transitionGrant(
      db,
      grant,
      { type: 'create_sent', at: NOW, startsAt: START },
      RULES,
    )

    expect(result.ok && result.value).toMatchObject({
      status: 'creating',
      attempts: 1,
      pin: PIN,
    })
    expect(await grantOf(id)).toMatchObject({ status: 'creating', attempts: 1 })
  })

  test('stores only the provider error kind on a failed call', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, { status: 'creating' })
    const grant = await grantOf(id)

    const first = await transitionGrant(
      db,
      grant,
      { type: 'call_failed', at: NOW, error: 'hub_offline' },
      RULES,
    )
    expect(first.ok && first.value.lastError).toBe('hub_offline')

    const again = await grantOf(id)
    const second = await transitionGrant(
      db,
      again,
      { type: 'call_failed', at: NOW, error: `bad reply with ${PIN}` },
      RULES,
    )
    expect(second.ok && second.value.lastError).toBe('unknown')
    const stored = await db.execute(
      sql`select last_error from access_grant where id = ${id}`,
    )
    expect(stored.rows[0]?.last_error).toBe('unknown')
  })

  test('returns a conflict when the stored status moved since the model saw it', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, { status: 'creating' })
    const seen = await grantOf(id)
    await db.execute(
      sql`update access_grant set status = 'confirmed' where id = ${id}`,
    )

    const result = await transitionGrant(
      db,
      seen,
      { type: 'seen', at: NOW, providerKeyId: '77' },
      RULES,
    )

    expect(result).toEqual({
      ok: false,
      error: { kind: 'conflict', grantId: id },
    })
    expect((await grantOf(id)).providerKeyId).toBeNull()
  })

  test('returns a conflict when only an attempt counter moved', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, {
      status: 'creating',
      attempts: 1,
    })
    const seen = await grantOf(id)
    await db.execute(sql`update access_grant set attempts = 2 where id = ${id}`)

    const result = await transitionGrant(
      db,
      seen,
      { type: 'create_sent', at: NOW, startsAt: START },
      RULES,
    )

    expect(result).toMatchObject({ ok: false, error: { kind: 'conflict' } })
  })

  test('returns the model refusal without writing', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, {
      firstShownAt: new Date('2027-01-09T10:00:00Z'),
    })
    const grant = await grantOf(id)

    const result = await transitionGrant(
      db,
      grant,
      { type: 'revoke', at: NOW, reason: 'dates_changed' },
      RULES,
    )

    expect(result).toEqual({
      ok: false,
      error: { kind: 'refused', grantId: id, error: { kind: 'protected' } },
    })
    expect((await grantOf(id)).status).toBe('confirmed')
  })

  test('lifting a hold while another live grant holds the slot is a typed error, not a thrown one', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const held = await seedGrant(stayId, pointId, { revokeHeld: true })
    await seedGrant(stayId, pointId)
    const grant = await grantOf(held)

    const outcome = await db.transaction(async (tx) => {
      const result = await transitionGrant(
        tx,
        grant,
        { type: 'unhold', at: NOW },
        RULES,
      )
      await tx.execute(sql`select 1`)
      return result
    })

    expect(outcome).toEqual({
      ok: false,
      error: { kind: 'live_grant_exists', grantId: held },
    })
  })

  test('does not overwrite first_shown_at set meanwhile by the guest page', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, {
      status: 'planned',
      attempts: 0,
    })
    const grant = await grantOf(id)
    await markGrantShown(db, id, NOW)

    await transitionGrant(
      db,
      grant,
      { type: 'create_sent', at: NOW, startsAt: START },
      RULES,
    )

    expect((await grantOf(id)).firstShownAt).toEqual(NOW)
  })
})

describe('applyDiffActions', () => {
  async function heldAndReplacement() {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const held = await seedGrant(stayId, pointId, { revokeHeld: true })
    const live = await seedGrant(stayId, pointId)
    const grants = [await grantOf(held), await grantOf(live)]
    return { held, live, grants }
  }

  test('a release after a retire works in one transaction', async () => {
    const { held, live, grants } = await heldAndReplacement()
    const actions: readonly DiffAction[] = [
      {
        kind: 'transition',
        grantId: live,
        event: { type: 'revoke', at: NOW, reason: 'dates_changed' },
      },
      { kind: 'transition', grantId: held, event: { type: 'unhold', at: NOW } },
    ]

    const result = await db.transaction((tx) =>
      applyDiffActions(tx, cipher, actions, { grants, rules: RULES }),
    )

    expect(result.ok).toBe(true)
    expect(await grantOf(live)).toMatchObject({ status: 'revoking' })
    expect(await grantOf(held)).toMatchObject({
      status: 'confirmed',
      revokeHeld: false,
    })
  })

  test('the release before the retire fails at that action and names it', async () => {
    const { held, live, grants } = await heldAndReplacement()
    const actions: readonly DiffAction[] = [
      { kind: 'transition', grantId: held, event: { type: 'unhold', at: NOW } },
      {
        kind: 'transition',
        grantId: live,
        event: { type: 'revoke', at: NOW, reason: 'dates_changed' },
      },
    ]

    const result = await applyDiffActions(db, cipher, actions, {
      grants,
      rules: RULES,
    })

    expect(result).toEqual({
      ok: false,
      error: { kind: 'live_grant_exists', grantId: held, actionIndex: 0 },
    })
    expect(await grantOf(live)).toMatchObject({ status: 'confirmed' })
  })

  test('plans new grants after a retire of the same slot and returns the new snapshot', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const old = await seedGrant(stayId, pointId, { keyName: 'aptm-t-ord-1' })
    const grants = [await grantOf(old)]
    const fresh = newGrant(stayId, pointId, 'aptm-t-ord-2')
    const actions: readonly DiffAction[] = [
      {
        kind: 'transition',
        grantId: old,
        event: { type: 'revoke', at: NOW, reason: 'dates_changed' },
      },
      { kind: 'plan', grant: fresh, pinChange: null },
    ]

    const result = await applyDiffActions(db, cipher, actions, {
      grants,
      rules: RULES,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.map((g) => [g.id, g.status])).toEqual([
      [old, 'revoking'],
      [fresh.id, 'planned'],
    ])
  })

  test('planning before the retire hits the unique index as a typed error', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const old = await seedGrant(stayId, pointId, { keyName: 'aptm-t-ord2-1' })
    const grants = [await grantOf(old)]
    const fresh = newGrant(stayId, pointId, 'aptm-t-ord2-2')
    const actions: readonly DiffAction[] = [
      { kind: 'plan', grant: fresh, pinChange: null },
    ]

    const result = await applyDiffActions(db, cipher, actions, {
      grants,
      rules: RULES,
    })

    expect(result).toEqual({
      ok: false,
      error: { kind: 'live_grant_exists', grantId: fresh.id, actionIndex: 0 },
    })
  })

  test('chains two events on the same grant using the state after the first', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, { status: 'revoking' })
    const grants = [await grantOf(id)]
    const actions: readonly DiffAction[] = [
      {
        kind: 'transition',
        grantId: id,
        event: { type: 'delete_sent', at: NOW },
      },
      { kind: 'transition', grantId: id, event: { type: 'gone', at: NOW } },
    ]

    const result = await applyDiffActions(db, cipher, actions, {
      grants,
      rules: RULES,
    })

    expect(result.ok).toBe(true)
    expect(await grantOf(id)).toMatchObject({
      status: 'revoked',
      deleteAttempts: 1,
    })
  })

  test('an action for a grant outside the snapshot is unknown_grant; an empty list is a no-op', async () => {
    const missing = newId()
    const bad = await applyDiffActions(
      db,
      cipher,
      [
        {
          kind: 'transition',
          grantId: missing,
          event: { type: 'unhold', at: NOW },
        },
      ],
      { grants: [], rules: RULES },
    )
    const empty = await applyDiffActions(db, cipher, [], {
      grants: [],
      rules: RULES,
    })

    expect(bad).toEqual({
      ok: false,
      error: { kind: 'unknown_grant', grantId: missing, actionIndex: 0 },
    })
    expect(empty).toEqual({ ok: true, value: [] })
  })

  test('a stale snapshot is a conflict at the right action', async () => {
    const stayId = await makeStay()
    const pointId = await makePoint()
    const id = await seedGrant(stayId, pointId, { status: 'revoking' })
    const grants = [await grantOf(id)]
    await db.execute(
      sql`update access_grant set status = 'revoked' where id = ${id}`,
    )

    const result = await applyDiffActions(
      db,
      cipher,
      [{ kind: 'transition', grantId: id, event: { type: 'gone', at: NOW } }],
      { grants, rules: RULES },
    )

    expect(result).toEqual({
      ok: false,
      error: { kind: 'conflict', grantId: id, actionIndex: 0 },
    })
  })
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
