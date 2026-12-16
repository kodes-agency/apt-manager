// Opening /s/<token> against a real Postgres: the token is looked up by its hash, every failure looks the same to
// the guest, failures are counted per client and block it, and the first and last open are recorded.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { insertLink } from '#/modules/guest-links/index.server'
import { issueLink } from '#/modules/guest-links'
import { newLinkToken } from '#/platform/crypto/tokens'
import { createFailureLimiter } from '#/platform/rate-limit'
import type { FailureLimiter } from '#/platform/rate-limit'
import {
  NOW,
  captureLogs,
  cipher,
  db,
  insertStay,
  resetTables,
} from './check-in-flows.test-support'
import { openGuestLink } from './open-guest-link'
import { listGuestActivity } from './list-upcoming-stays'

const ORIGIN = 'https://stay.example.com'
const CLIENT = '203.0.113.7'
const MINUTE = 60_000
const minutesAfter = (from: Date, minutes: number): Date =>
  new Date(from.getTime() + minutes * MINUTE)

function newLimiter(): FailureLimiter {
  return createFailureLimiter({
    maxFailures: 3,
    windowMs: 10 * MINUTE,
    blockMs: 15 * MINUTE,
    maxKeys: 100,
  })
}

const LOOKUP_CAP = 6

function newLookupLimiter(): FailureLimiter {
  return createFailureLimiter({
    maxFailures: LOOKUP_CAP,
    windowMs: 10 * MINUTE,
    blockMs: 10 * MINUTE,
    maxKeys: 100,
  })
}

async function stayWithLink(): Promise<{ stayId: string; token: string }> {
  const stayId = await insertStay()
  const issued = issueLink({
    stayId,
    departureOn: '2027-01-12',
    checkOutAt: null,
    graceDays: 1,
    origin: ORIGIN,
  })
  if (!issued.ok) throw new Error(issued.error)
  const inserted = await insertLink(
    db,
    cipher,
    issued.value.record,
    issued.value.secret,
  )
  if (!inserted.ok) throw new Error(inserted.error)
  return { stayId, token: issued.value.secret.token }
}

async function openTimes(
  stayId: string,
): Promise<{ first: string | null; last: string | null }> {
  const rows = await db.execute<{
    first: string | null
    last: string | null
  }>(
    sql`select to_char(first_opened_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as first,
      to_char(last_opened_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last
      from guest_link where stay_id = ${stayId}`,
  )
  const row = rows.rows.at(0)
  if (row === undefined) throw new Error('no link row')
  return row
}

function open(
  token: string,
  limiter: FailureLimiter,
  now = NOW,
  clientKey: string | null = CLIENT,
  lookupLimiter: FailureLimiter = newLookupLimiter(),
) {
  return openGuestLink(
    { token, clientKey },
    { db, now: () => now, limiter, lookupLimiter },
  )
}

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('openGuestLink', () => {
  test('the last valid millisecond becomes an exclusive cache deadline, including for images', async () => {
    const { token, stayId } = await stayWithLink()
    await db.execute(
      sql`update guest_link set expires_at=${NOW.toISOString()} where stay_id=${stayId}`,
    )
    for (const asset of [true, false]) {
      const read = (time: number) =>
        openGuestLink(
          { token, asset, clientKey: CLIENT },
          {
            db,
            limiter: newLimiter(),
            lookupLimiter: newLookupLimiter(),
            now: () => new Date(time),
          },
        )
      const time = NOW.getTime()
      expect(await read(time)).toMatchObject({
        kind: 'ok',
        linkUntil: time + 1,
      })
      expect((await read(time + 1)).kind).not.toBe('ok')
    }
  })
  test('only the first successful open requests an owner activity update', async () => {
    const { token } = await stayWithLink()
    let runs = 0
    const deps = {
      db,
      now: () => NOW,
      limiter: newLimiter(),
      lookupLimiter: newLookupLimiter(),
      onFirstOpen: () => {
        runs++
      },
    }
    await openGuestLink({ token: 'unavailable', clientKey: CLIENT }, deps)
    expect(runs).toBe(0)
    const visits = await Promise.all(
      Array.from({ length: 6 }, () =>
        openGuestLink({ token, clientKey: CLIENT }, deps),
      ),
    )
    expect(visits.every((v) => v.kind === 'ok')).toBe(true)
    await openGuestLink({ token, clientKey: CLIENT }, deps)
    await openGuestLink({ token, clientKey: CLIENT }, deps)
    expect(runs).toBe(1)
  })
  test.each(['held', 'no-show', 'cancelled', 'purged'])(
    'a %s notice never becomes activity after reinstatement',
    async (state) => {
      const { stayId, token } = await stayWithLink()
      if (state === 'held')
        await db.execute(
          sql`update guest_link set revoke_held=true where stay_id=${stayId}`,
        )
      if (state === 'no-show')
        await db.execute(
          sql`update stay set no_show_at=${NOW},no_show_by='owner' where id=${stayId}`,
        )
      if (state === 'cancelled')
        await db.execute(
          sql`update stay set status='cancelled',cancelled_at=${NOW} where id=${stayId}`,
        )
      if (state === 'purged')
        await db.execute(
          sql`update stay set purged_at=${NOW} where id=${stayId}`,
        )
      let runs = 0
      const visit = (now: Date) =>
        openGuestLink(
          { token, clientKey: CLIENT },
          {
            db,
            limiter: newLimiter(),
            lookupLimiter: newLookupLimiter(),
            now: () => now,
            onFirstOpen: () => {
              runs++
            },
          },
        )
      await visit(NOW)
      expect(await openTimes(stayId)).toEqual({ first: null, last: null })
      expect(runs).toBe(0)
      await db.execute(
        sql`update guest_link set revoke_held=false where stay_id=${stayId}`,
      )
      await db.execute(
        sql`update stay set status='confirmed',cancelled_at=null,no_show_at=null,no_show_by=null,purged_at=null where id=${stayId}`,
      )
      const later = minutesAfter(NOW, 1)
      expect(await listGuestActivity(db, later, 1)).toEqual([])
      await visit(later)
      expect(runs).toBe(1)
      expect(await listGuestActivity(db, later, 1)).toMatchObject([
        { stayId, kind: 'opened', at: later.toISOString() },
      ])
    },
  )

  test('a live link opens its stay and records the first and last open', async () => {
    const { stayId, token } = await stayWithLink()

    const first = await open(token, newLimiter())
    const later = minutesAfter(NOW, 30)
    await open(token, newLimiter(), later)

    expect(first).toMatchObject({ kind: 'ok', stayId, held: false })
    expect(await openTimes(stayId)).toEqual({
      first: NOW.toISOString(),
      last: later.toISOString(),
    })
  })

  test('opens seconds apart leave the last open alone, and one a minute later moves it', async () => {
    const { stayId, token } = await stayWithLink()

    await open(token, newLimiter())
    await open(token, newLimiter(), new Date(NOW.getTime() + 20_000))
    expect((await openTimes(stayId)).last).toBe(NOW.toISOString())

    const later = new Date(NOW.getTime() + MINUTE)
    await open(token, newLimiter(), later)
    expect((await openTimes(stayId)).last).toBe(later.toISOString())
  })

  test('unknown, revoked, expired and malformed tokens all get the same answer', async () => {
    const revoked = await stayWithLink()
    await db.execute(
      sql`update guest_link set revoked_at = now(), revoke_reason = 'rotated' where stay_id = ${revoked.stayId}`,
    )
    const expired = await stayWithLink()
    await db.execute(
      sql`update guest_link set expires_at = ${minutesAfter(NOW, -1).toISOString()}::timestamptz where stay_id = ${expired.stayId}`,
    )

    const answers = await Promise.all(
      [newLinkToken(), revoked.token, expired.token, 'not a token', ''].map(
        (token) => open(token, newLimiter()),
      ),
    )

    expect(answers).toEqual(Array(5).fill({ kind: 'unavailable' }))
  })

  test('a refused open never records an open', async () => {
    const { stayId, token } = await stayWithLink()
    await db.execute(
      sql`update guest_link set revoked_at = now(), revoke_reason = 'rotated' where stay_id = ${stayId}`,
    )

    await open(token, newLimiter())

    expect((await openTimes(stayId)).first).toBeNull()
  })

  test('a client that fails too often is blocked for every token that does not open, while other clients are not', async () => {
    const revoked = await stayWithLink()
    await db.execute(
      sql`update guest_link set revoked_at = now(), revoke_reason = 'rotated' where stay_id = ${revoked.stayId}`,
    )
    const limiter = newLimiter()
    for (let i = 0; i < 3; i += 1) await open(newLinkToken(), limiter)

    expect(await open(newLinkToken(), limiter)).toEqual({
      kind: 'rate_limited',
    })
    expect(await open(revoked.token, limiter)).toEqual({
      kind: 'rate_limited',
    })
    expect(await open('not a token', limiter)).toEqual({
      kind: 'rate_limited',
    })
    expect(await open(newLinkToken(), limiter, NOW, '198.51.100.9')).toEqual({
      kind: 'unavailable',
    })
    expect(await open(newLinkToken(), limiter, minutesAfter(NOW, 16))).toEqual({
      kind: 'unavailable',
    })
  })

  test('a live link still opens from a blocked address, and the open is recorded', async () => {
    const { stayId, token } = await stayWithLink()
    const limiter = newLimiter()
    for (let i = 0; i < 3; i += 1) await open(newLinkToken(), limiter)

    expect(await open(token, limiter)).toMatchObject({ kind: 'ok', stayId })
    expect((await openTimes(stayId)).first).toBe(NOW.toISOString())
    expect(await open(newLinkToken(), limiter)).toEqual({
      kind: 'rate_limited',
    })
  })

  test('a blocked address gets lookups only up to the cap, then every token is refused until the window ends', async () => {
    const { stayId, token } = await stayWithLink()
    const limiter = newLimiter()
    const lookups = newLookupLimiter()
    for (let i = 0; i < 3; i += 1) {
      await open(newLinkToken(), limiter, NOW, CLIENT, lookups)
    }
    for (let i = 0; i < LOOKUP_CAP - 1; i += 1) {
      await open(newLinkToken(), limiter, NOW, CLIENT, lookups)
    }
    expect(await open(token, limiter, NOW, CLIENT, lookups)).toMatchObject({
      kind: 'ok',
      stayId,
    })

    const logs = await captureLogs(async () => {
      expect(await open(token, limiter, NOW, CLIENT, lookups)).toEqual({
        kind: 'rate_limited',
      })
    })

    expect(logs).not.toContain(token)
    expect(
      await open(token, limiter, NOW, '198.51.100.9', lookups),
    ).toMatchObject({ kind: 'ok', stayId })
    expect(
      await open(token, limiter, minutesAfter(NOW, 16), CLIENT, lookups),
    ).toMatchObject({ kind: 'ok', stayId })
  })

  test('an address that is not blocked is not counted toward the lookup cap', async () => {
    const { token } = await stayWithLink()
    const lookups = newLookupLimiter()
    for (let i = 0; i < LOOKUP_CAP * 2; i += 1) {
      expect(
        await open(token, newLimiter(), NOW, CLIENT, lookups),
      ).toMatchObject({ kind: 'ok' })
    }

    expect(lookups.size()).toBe(0)
  })

  test('a malformed token is never looked up, so it does not count toward the lookup cap', async () => {
    const limiter = newLimiter()
    const lookups = newLookupLimiter()
    for (let i = 0; i < LOOKUP_CAP * 2; i += 1) {
      await open('not a token', limiter, NOW, CLIENT, lookups)
    }

    expect(limiter.isBlocked(CLIENT, NOW)).toBe(true)
    expect(lookups.size()).toBe(0)
  })

  test('requests without a client address share one count', async () => {
    const { token } = await stayWithLink()
    const limiter = newLimiter()
    for (let i = 0; i < 3; i += 1) {
      await open(newLinkToken(), limiter, NOW, null)
    }

    expect(await open(newLinkToken(), limiter, NOW, null)).toEqual({
      kind: 'rate_limited',
    })
    expect(await open(token, limiter, NOW, null)).toMatchObject({ kind: 'ok' })
  })

  test('a cancelled stay with a held code still opens, flagged as held', async () => {
    const { stayId, token } = await stayWithLink()
    await db.execute(
      sql`update guest_link set revoke_held = true where stay_id = ${stayId}`,
    )

    expect(await open(token, newLimiter())).toMatchObject({
      kind: 'ok',
      stayId,
      held: true,
    })
  })

  test('the log says why an open was refused, never the token', async () => {
    const token = newLinkToken()

    const logs = await captureLogs(async () => {
      await open(token, newLimiter())
    })

    expect(logs).toContain('guest_link_refused')
    expect(logs).toContain('unknown')
    expect(logs).not.toContain(token)
    expect(logs).not.toContain(CLIENT)
  })
})
