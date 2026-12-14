// The access repo against a real Postgres: encryption round trip and AAD binding, the one-live-grant index as a typed
// error, optimistic transitions and ordering inside one transaction. The loaders the flows use and the guest page read
// are in repo-reads.db.test.ts.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import type { DiffAction } from './model/diff'
import {
  applyDiffActions,
  insertPlannedGrant,
  loadGrantsForStay,
  markGrantShown,
  transitionGrant,
} from './repo'
import {
  db,
  cipher,
  otherCipher,
  RULES,
  NOW,
  START,
  PIN,
  makeStay,
  makePoint,
  seedGrant,
  grantOf,
  newGrant,
  emptyTables,
} from './repo.test-support'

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
