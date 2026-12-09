// The guest-links repo against a real Postgres: insert and the one-active-link guard, token lookup, the plans of the
// model applied as updates, write-back bookkeeping and the encrypted temporary URL.
import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import { waitForAdvisoryLockWaiter } from '../../../test/support/advisory-waiters'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { hashToken } from '#/platform/crypto/tokens'
import { LOCK_WAIT_MS, isLockTimeout } from '#/platform/db/lock-timeout'
import { aLink, aStay, now } from './model/fixtures.test-util'
import { issueLink } from './model/issue-link'
import type { IssuedLink } from './model/issue-link'
import { planCancellation, planReleaseHeld } from './model/cancel-link'
import { planReplace } from './model/replace-link'
import {
  applyCancelPlan,
  applyReplacePlan,
  findCurrentLink,
  findLinkByTokenHash,
  getLinkUrl,
  insertLink,
  lastLinkWriteAt,
  listLinksNeedingWrite,
  lockStayLinks,
  markWriteFailed,
  markWriteSucceeded,
  purgeLinksExpiredBefore,
  recordLinkOpen,
  setLinkExpiry,
  unholdLink,
} from './repo'
import { guestLink } from './schema'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: 'cd'.repeat(32) }),
)
const ORIGIN = 'https://stay.example.com'
const FIRST_BOOKING = 7_200_000
let nextBooking = FIRST_BOOKING
const createdStays: string[] = []

afterEach(async () => {
  if (createdStays.length === 0) return
  await db.delete(guestLink).where(inArray(guestLink.stayId, createdStays))
  await db.execute(
    sql`delete from stay where id in (${sql.join(
      createdStays.map((id) => sql`${id}`),
      sql`, `,
    )})`,
  )
  createdStays.length = 0
})

afterAll(async () => {
  await db.$client.end()
})

// guest-links does not own the stay table, so the tests add stays with plain SQL.
async function makeStay(): Promise<string> {
  const id = randomUUID()
  await db.execute(
    sql`insert into stay (id, beds24_booking_id, beds24_room_id, status, arrival_on, departure_on, beds24_status, beds24_modified_at, last_synced_at)
        values (${id}, ${nextBooking++}, 761494, 'confirmed', '2027-01-10', '2027-01-12', 'confirmed', now(), now())`,
  )
  createdStays.push(id)
  return id
}

function issue(stayId: string, graceDays = 1): IssuedLink {
  const issued = issueLink({
    stayId,
    departureOn: '2027-01-12',
    checkOutAt: null,
    graceDays,
    origin: ORIGIN,
  })
  if (!issued.ok) throw new Error('issue failed')
  return issued.value
}

async function insertOf(stayId: string) {
  const { record, secret } = issue(stayId)
  return insertLink(db, cipher, record, secret)
}

async function seedLink(stayId?: string) {
  const id = stayId ?? (await makeStay())
  const issued = issue(id)
  const inserted = await insertLink(db, cipher, issued.record, issued.secret)
  if (!inserted.ok) throw new Error('insert failed')
  return { stayId: id, issued, link: inserted.value }
}

async function rawRow(linkId: string) {
  const row = (
    await db.select().from(guestLink).where(eq(guestLink.id, linkId))
  ).at(0)
  return row
}

describe('insertLink', () => {
  test('stores the hash and the encrypted url, never the token', async () => {
    const { issued, link } = await seedLink()

    expect(link).toMatchObject({
      id: issued.record.id,
      stayId: issued.record.stayId,
      tokenHash: hashToken(issued.secret.token),
      expiresAt: issued.record.expiresAt,
      revokedAt: null,
      revokeHeld: false,
      writtenAt: null,
      writeAttempts: 0,
      lastWriteError: null,
    })
    const row = await rawRow(issued.record.id)
    expect(row?.urlEnc).not.toBeNull()
    expect(JSON.stringify(row)).not.toContain(issued.secret.token)
    expect(row?.urlEnc).not.toContain('stay.example.com')
  })

  test('a second active link for the stay is a typed error and writes nothing', async () => {
    const { stayId } = await seedLink()

    const second = await insertOf(stayId)

    expect(second).toEqual({ ok: false, error: 'active_link_exists' })
    expect(
      await db.select().from(guestLink).where(eq(guestLink.stayId, stayId)),
    ).toHaveLength(1)
  })

  test('two concurrent inserts for one stay: exactly one wins', async () => {
    const stayId = await makeStay()
    const results = await Promise.all([insertOf(stayId), insertOf(stayId)])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, error: 'active_link_exists' },
    ])
  })

  test('a revoked link does not block a new one', async () => {
    const { stayId, link } = await seedLink()
    await applyCancelPlan(db, {
      action: 'revoke',
      linkId: link.id,
      revokedAt: now(),
      reason: 'cancelled',
    })
    expect((await insertOf(stayId)).ok).toBe(true)
  })
})

describe('lookups', () => {
  test('findLinkByTokenHash returns the row for the hash, revoked ones included', async () => {
    const { issued, link } = await seedLink()
    expect(
      await findLinkByTokenHash(db, hashToken(issued.secret.token)),
    ).toEqual(link)
    await applyCancelPlan(db, {
      action: 'revoke',
      linkId: link.id,
      revokedAt: now(),
      reason: 'cancelled',
    })
    const found = await findLinkByTokenHash(db, hashToken(issued.secret.token))
    expect(found).toMatchObject({ id: link.id, revokeReason: 'cancelled' })
  })

  test('findLinkByTokenHash is null for an unknown hash', async () => {
    expect(await findLinkByTokenHash(db, hashToken('nope'))).toBeNull()
  })

  test('findCurrentLink prefers the unrevoked link, else the newest revoked one', async () => {
    const stayId = await makeStay()
    expect(await findCurrentLink(db, stayId)).toBeNull()

    const first = await seedLink(stayId)
    const plan = planReplace({
      current: first.link,
      stay: aStay({ id: stayId }),
      infoItemId: null,
      graceDays: 1,
      origin: ORIGIN,
      now: now(),
    })
    if (!plan.ok) throw new Error('plan failed')
    await applyReplacePlan(db, cipher, plan.value)
    expect((await findCurrentLink(db, stayId))?.id).toBe(plan.value.record.id)

    await applyCancelPlan(db, {
      action: 'revoke',
      linkId: plan.value.record.id,
      revokedAt: now(),
      reason: 'cancelled',
    })
    const latest = await findCurrentLink(db, stayId)
    expect(latest).toMatchObject({
      id: plan.value.record.id,
      revokeReason: 'cancelled',
    })
  })
})

describe('applyReplacePlan', () => {
  test('revokes the old link as rotated and inserts the new one together', async () => {
    const { stayId, link } = await seedLink()
    const plan = planReplace({
      current: link,
      stay: aStay({ id: stayId }),
      infoItemId: 77,
      graceDays: 1,
      origin: ORIGIN,
      now: now(),
    })
    if (!plan.ok) throw new Error('plan failed')

    const result = await applyReplacePlan(db, cipher, plan.value)

    expect(result).toMatchObject({
      ok: true,
      value: { id: plan.value.record.id, revokedAt: null },
    })
    expect(await rawRow(link.id)).toMatchObject({
      revokeReason: 'rotated',
      revokedAt: now(),
      urlEnc: null,
    })
  })

  test('is refused when the old link was already revoked, and inserts nothing', async () => {
    const { stayId, link } = await seedLink()
    const plan = planReplace({
      current: link,
      stay: aStay({ id: stayId }),
      infoItemId: null,
      graceDays: 1,
      origin: ORIGIN,
      now: now(),
    })
    if (!plan.ok) throw new Error('plan failed')
    await applyCancelPlan(db, {
      action: 'revoke',
      linkId: link.id,
      revokedAt: now(),
      reason: 'cancelled',
    })

    expect(await applyReplacePlan(db, cipher, plan.value)).toEqual({
      ok: false,
      error: 'not_active',
    })
    expect(await rawRow(plan.value.record.id)).toBeUndefined()
  })

  test('two concurrent replaces of one link: one wins, one link stays active', async () => {
    const { stayId, link } = await seedLink()
    const planOf = () => {
      const plan = planReplace({
        current: link,
        stay: aStay({ id: stayId }),
        infoItemId: null,
        graceDays: 1,
        origin: ORIGIN,
        now: now(),
      })
      if (!plan.ok) throw new Error('plan failed')
      return plan.value
    }
    const results = await Promise.all([
      applyReplacePlan(db, cipher, planOf()),
      applyReplacePlan(db, cipher, planOf()),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, error: 'not_active' },
    ])
    const rows = await db
      .select()
      .from(guestLink)
      .where(eq(guestLink.stayId, stayId))
    expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1)
  })
})

describe('cancellation plans', () => {
  test('revoke sets the reason and clears the stored url and the hold', async () => {
    const { link } = await seedLink()
    const changed = await applyCancelPlan(db, {
      action: 'revoke',
      linkId: link.id,
      revokedAt: now(),
      reason: 'cancelled',
    })
    expect(changed).toBe(true)
    expect(await rawRow(link.id)).toMatchObject({
      revokedAt: now(),
      revokeReason: 'cancelled',
      revokeHeld: false,
      urlEnc: null,
    })
  })

  test('revoke_held keeps the link working, then "revoke now" ends it', async () => {
    const { link } = await seedLink()
    expect(
      await applyCancelPlan(db, { action: 'revoke_held', linkId: link.id }),
    ).toBe(true)
    const held = await findCurrentLink(db, link.stayId)
    expect(held).toMatchObject({ revokeHeld: true, revokedAt: null })
    if (held === null) throw new Error('missing')

    const release = planReleaseHeld({ link: held, now: now() })
    expect(await applyCancelPlan(db, release)).toBe(true)
    expect(await rawRow(link.id)).toMatchObject({
      revokeReason: 'cancelled',
      revokeHeld: false,
    })
  })

  test('none, and a link that is already revoked, change nothing', async () => {
    const { link } = await seedLink()
    expect(await applyCancelPlan(db, { action: 'none' })).toBe(false)
    const plan = planCancellation({ link, codeProtected: false, now: now() })
    expect(await applyCancelPlan(db, plan)).toBe(true)
    expect(await applyCancelPlan(db, plan)).toBe(false)
    expect(
      await applyCancelPlan(db, { action: 'revoke_held', linkId: link.id }),
    ).toBe(false)
  })

  test('unholdLink clears the hold on an unrevoked link only', async () => {
    const { link } = await seedLink()
    await applyCancelPlan(db, { action: 'revoke_held', linkId: link.id })
    expect(await unholdLink(db, link.id)).toBe(true)
    expect((await rawRow(link.id))?.revokeHeld).toBe(false)
    expect(await unholdLink(db, randomUUID())).toBe(false)
  })

  test('setLinkExpiry moves the expiry of an unrevoked link only', async () => {
    const { link } = await seedLink()
    const later = new Date('2027-01-20T21:59:59.999Z')
    expect(await setLinkExpiry(db, link.id, later)).toBe(true)
    expect((await rawRow(link.id))?.expiresAt).toEqual(later)
    await applyCancelPlan(db, {
      action: 'revoke',
      linkId: link.id,
      revokedAt: now(),
      reason: 'cancelled',
    })
    expect(await setLinkExpiry(db, link.id, now())).toBe(false)
  })
})

describe('write-back', () => {
  test('lists unwritten, unrevoked, unexpired, unheld links with the decrypted url', async () => {
    const pending = await seedLink()
    const written = await seedLink()
    await markWriteSucceeded(db, written.link.id, now())
    const revoked = await seedLink()
    await applyCancelPlan(db, {
      action: 'revoke',
      linkId: revoked.link.id,
      revokedAt: now(),
      reason: 'cancelled',
    })
    const held = await seedLink()
    await applyCancelPlan(db, { action: 'revoke_held', linkId: held.link.id })
    const expired = await seedLink()
    await setLinkExpiry(db, expired.link.id, new Date('2027-01-01T00:00:00Z'))

    const listed = await listLinksNeedingWrite(db, cipher, { now: now() })

    const mine = listed.filter((p) =>
      [pending, written, revoked, held, expired].some(
        (s) => s.link.id === p.link.id,
      ),
    )
    expect(mine).toEqual([
      { link: pending.link, url: pending.issued.secret.url },
    ])
  })

  test('respects the limit and lists oldest first', async () => {
    const a = await seedLink()
    const b = await seedLink()
    const listed = await listLinksNeedingWrite(db, cipher, {
      now: now(),
      limit: 1000,
    })
    const ids = listed.map((p) => p.link.id)
    expect(ids.indexOf(a.link.id)).toBeLessThan(ids.indexOf(b.link.id))
    expect(
      await listLinksNeedingWrite(db, cipher, { now: now(), limit: 1 }),
    ).toHaveLength(1)
  })

  test('lists never-tried links first, then the least recently tried', async () => {
    const triedFirst = await seedLink()
    const triedLater = await seedLink()
    await markWriteFailed(db, triedFirst.link.id, 'network')
    await markWriteFailed(db, triedLater.link.id, 'network')
    const fresh = await seedLink()

    const ids = (
      await listLinksNeedingWrite(db, cipher, { now: now(), limit: 1000 })
    ).map((p) => p.link.id)

    const order = [fresh, triedFirst, triedLater].map((s) =>
      ids.indexOf(s.link.id),
    )
    expect(order.every((i) => i >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((x, y) => x - y))
  })

  test('getLinkUrl gives one link its stored url until the write succeeded', async () => {
    const { link, issued } = await seedLink()

    expect(await getLinkUrl(db, cipher, link.id)).toBe(issued.secret.url)
    await markWriteSucceeded(db, link.id, now())
    expect(await getLinkUrl(db, cipher, link.id)).toBeNull()
    expect(await getLinkUrl(db, cipher, randomUUID())).toBeNull()
  })

  test('markWriteSucceeded marks it, clears the error and the stored url', async () => {
    const { link } = await seedLink()
    await markWriteFailed(db, link.id, 'network')

    const done = await markWriteSucceeded(db, link.id, now())

    expect(done).toMatchObject({
      ok: true,
      value: { writtenAt: now(), lastWriteError: null },
    })
    expect((await rawRow(link.id))?.urlEnc).toBeNull()
    expect(await markWriteSucceeded(db, randomUUID(), now())).toEqual({
      ok: false,
      error: 'not_found',
    })
  })

  test('markWriteFailed counts tries and keeps the kind', async () => {
    const { link } = await seedLink()
    await markWriteFailed(db, link.id, 'network')
    const second = await markWriteFailed(db, link.id, 'rate_limited')
    expect(second).toMatchObject({
      ok: true,
      value: { writeAttempts: 2, lastWriteError: 'rate_limited' },
    })
  })

  test('concurrent failures never lose a count', async () => {
    const { link } = await seedLink()
    await Promise.all([
      markWriteFailed(db, link.id, 'network'),
      markWriteFailed(db, link.id, 'network'),
      markWriteFailed(db, link.id, 'unknown'),
    ])
    expect((await rawRow(link.id))?.writeAttempts).toBe(3)
  })

  test('markWriteFailed refuses a kind outside the fixed list, vendor text included', async () => {
    const { link } = await seedLink()
    // @ts-expect-error a runtime guard for values that bypass the types
    const bad = await markWriteFailed(db, link.id, 'HTTP 500 https://x/s/tok')
    expect(bad).toEqual({ ok: false, error: 'invalid_error_kind' })
    expect(await rawRow(link.id)).toMatchObject({
      writeAttempts: 0,
      lastWriteError: null,
    })
  })

  test('markWriteFailed leaves an already written link alone', async () => {
    const { link } = await seedLink()
    await markWriteSucceeded(db, link.id, now())
    expect(await markWriteFailed(db, link.id, 'network')).toEqual({
      ok: false,
      error: 'not_pending',
    })
  })

  test('the database refuses an error value outside the fixed list (no vendor text)', async () => {
    const { link } = await seedLink()
    await expect(
      db
        .update(guestLink)
        .set({ lastWriteError: 'something odd' })
        .where(eq(guestLink.id, link.id)),
    ).rejects.toThrow()
  })
})

describe('recordLinkOpen', () => {
  test('keeps the first open and moves the last one', async () => {
    const { link } = await seedLink()
    const first = new Date('2027-01-08T10:00:00Z')
    const second = new Date('2027-01-09T10:00:00Z')

    await recordLinkOpen(db, link, first)
    const opened = (await findCurrentLink(db, link.stayId)) ?? aLink()
    await recordLinkOpen(db, opened, second)

    expect(await rawRow(link.id)).toMatchObject({
      firstOpenedAt: first,
      lastOpenedAt: second,
    })
  })

  test('a stale in-memory copy cannot overwrite the stored first open', async () => {
    const { link } = await seedLink()
    const first = new Date('2027-01-08T10:00:00Z')
    await recordLinkOpen(db, link, first) // link still says "never opened"
    await recordLinkOpen(db, link, new Date('2027-01-09T10:00:00Z'))
    expect((await rawRow(link.id))?.firstOpenedAt).toEqual(first)
  })

  test('an open less than a minute after the recorded one writes nothing', async () => {
    const { link } = await seedLink()
    const first = new Date('2027-01-08T10:00:00Z')
    await recordLinkOpen(db, link, first)

    // The copy is stale (it says "never opened"), so only the statement itself can tell it is too soon.
    await recordLinkOpen(db, link, new Date('2027-01-08T10:00:59Z'))

    expect((await rawRow(link.id))?.lastOpenedAt).toEqual(first)
  })

  test('an open a minute or more after the recorded one moves the last open', async () => {
    const { link } = await seedLink()
    await recordLinkOpen(db, link, new Date('2027-01-08T10:00:00Z'))
    const later = new Date('2027-01-08T10:01:00Z')

    await recordLinkOpen(db, link, later)

    expect((await rawRow(link.id))?.lastOpenedAt).toEqual(later)
  })

  test('a copy that already shows a recent open does not even ask the database', async () => {
    const { link } = await seedLink()
    // The stored row was never opened; only the in-memory copy says "30 seconds ago".
    const copy = { ...link, lastOpenedAt: new Date('2027-01-08T10:00:30Z') }

    await recordLinkOpen(db, copy, new Date('2027-01-08T10:00:45Z'))

    expect((await rawRow(link.id))?.lastOpenedAt).toBeNull()
  })
})

describe('purgeLinksExpiredBefore', () => {
  test('deletes links that expired before the cutoff and keeps the rest', async () => {
    const old = await seedLink()
    await setLinkExpiry(db, old.link.id, new Date('2026-10-01T00:00:00Z'))
    const fresh = await seedLink()

    const deleted = await purgeLinksExpiredBefore(
      db,
      new Date('2026-11-01T00:00:00Z'),
    )

    expect(deleted).toBe(1)
    expect(await rawRow(old.link.id)).toBeUndefined()
    expect(await rawRow(fresh.link.id)).toBeDefined()
  })
})

describe('expiry follows the stay', () => {
  test('a link past its old expiry, moved later, is listed for its write again', async () => {
    const { link } = await seedLink()
    const afterOldExpiry = new Date(link.expiresAt.getTime() + 60_000)
    const listed = async () =>
      (await listLinksNeedingWrite(db, cipher, { now: afterOldExpiry })).map(
        (p) => p.link.id,
      )
    expect(await listed()).not.toContain(link.id)

    const extended = new Date(link.expiresAt.getTime() + 3 * 86_400_000)
    expect(await setLinkExpiry(db, link.id, extended)).toBe(true)
    expect(await listed()).toContain(link.id)
  })

  test('setLinkExpiry never touches a revoked link, held ones included', async () => {
    const { link } = await seedLink()
    await applyCancelPlan(db, { action: 'revoke_held', linkId: link.id })
    const later = new Date('2027-02-01T21:59:59.999Z')
    expect(await setLinkExpiry(db, link.id, later)).toBe(true)
    await applyCancelPlan(
      db,
      planReleaseHeld({ link: { ...link, revokeHeld: true }, now: now() }),
    )
    expect(await setLinkExpiry(db, link.id, now())).toBe(false)
    expect((await rawRow(link.id))?.expiresAt).toEqual(later)
  })
})

describe('lastLinkWriteAt (input for decideApply)', () => {
  test('is null for a stay whose link was never written', async () => {
    const { stayId } = await seedLink()
    expect(await lastLinkWriteAt(db, stayId)).toBeNull()
  })

  test("is the latest write of any of the stay's links, also after a replace", async () => {
    const { stayId, link } = await seedLink()
    const firstWrite = new Date('2027-01-02T10:00:00Z')
    await markWriteSucceeded(db, link.id, firstWrite)
    const plan = planReplace({
      current: link,
      stay: aStay({ id: stayId }),
      infoItemId: 55,
      graceDays: 1,
      origin: ORIGIN,
      now: now(),
    })
    if (!plan.ok) throw new Error('plan failed')
    await applyReplacePlan(db, cipher, plan.value)
    // The new link is not written yet: the old link's write still counts.
    expect(await lastLinkWriteAt(db, stayId)).toEqual(firstWrite)
    const secondWrite = new Date('2027-01-05T10:00:00Z')
    await markWriteSucceeded(db, plan.value.record.id, secondWrite)
    expect(await lastLinkWriteAt(db, stayId)).toEqual(secondWrite)
  })
})

// The wait the tests use where production waits LOCK_WAIT_MS.
const SHORT_WAIT_MS = 200

describe('lockStayLinks wait', () => {
  async function lockTimeoutAfterLock(waitMs?: number): Promise<string> {
    return db.transaction(async (tx) => {
      await lockStayLinks(tx, randomUUID(), waitMs)
      const result = await tx.execute(
        sql`select current_setting('lock_timeout') as value`,
      )
      return String(result.rows.at(0)?.value)
    })
  }

  test('waits 5000 ms in production (the default) and as long as the caller says in tests', async () => {
    expect(LOCK_WAIT_MS).toBe(5_000)
    expect(await lockTimeoutAfterLock()).toBe('5s')
    expect(await lockTimeoutAfterLock(SHORT_WAIT_MS)).toBe('200ms')
  })
})

describe('lockStayLinks (Replace vs the 5-minute write-back)', () => {
  /**
   * Holds the lock for stay `first` while a second transaction asks for stay `second`; returns the event order. The
   * holder lets go only once the outcome is certain: for another stay when the second transaction has finished, for the
   * same stay when the second one is seen waiting on the lock. No sleeping on a guess.
   */
  async function race(first: string, second: string): Promise<string[]> {
    const events: string[] = []
    let locked: () => void = () => undefined
    const firstLocked = new Promise<void>((resolve) => {
      locked = resolve
    })
    let release: () => void = () => undefined
    const mayFinish = new Promise<void>((resolve) => {
      release = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockStayLinks(tx, first)
      events.push('first locked')
      locked()
      await mayFinish
      events.push('first done')
    })
    await firstLocked
    const waiter = db.transaction(async (tx) => {
      await lockStayLinks(tx, second)
      events.push('second locked')
    })
    if (first === second) {
      await waitForAdvisoryLockWaiter(db, 'the stay lock')
    } else {
      await waiter
    }
    release()
    await Promise.all([holder, waiter])
    return events
  }

  test('a second caller for the same stay waits until the first commits', async () => {
    const stayId = await makeStay()
    expect(await race(stayId, stayId)).toEqual([
      'first locked',
      'first done',
      'second locked',
    ])
  })

  test('another stay does not wait', async () => {
    const a = await makeStay()
    const b = await makeStay()
    expect(await race(a, b)).toEqual([
      'first locked',
      'second locked',
      'first done',
    ])
  })

  test('a waiter gives up when its wait runs out, with a lock timeout', async () => {
    const stayId = await makeStay()
    let release: () => void = () => undefined
    let locked: () => void = () => undefined
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockStayLinks(tx, stayId)
      locked()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isLocked
    const startedAt = Date.now()

    const waited = await db
      .transaction(async (tx) => {
        await lockStayLinks(tx, stayId, SHORT_WAIT_MS)
      })
      .then(
        () => 'locked',
        (error: unknown) => (isLockTimeout(error) ? 'timed out' : 'other'),
      )
    const waitedMs = Date.now() - startedAt
    release()
    await holder

    expect(waited).toBe('timed out')
    expect(waitedMs).toBeGreaterThanOrEqual(SHORT_WAIT_MS - 50)
    expect(waitedMs).toBeLessThan(SHORT_WAIT_MS * 10)
  })

  test('the lock ends with the transaction, also on rollback', async () => {
    const stayId = await makeStay()
    await expect(
      db.transaction(async (tx) => {
        await lockStayLinks(tx, stayId)
        throw new Error('write failed')
      }),
    ).rejects.toThrow('write failed')
    // Released: taking it again returns at once (a leaked lock would hang until the test times out).
    const again = db.transaction(async (tx) => {
      await lockStayLinks(tx, stayId)
      return 'locked again'
    })
    await expect(again).resolves.toBe('locked again')
  })
})
