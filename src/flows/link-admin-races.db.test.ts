// Owner "resend link" and "replace link" in the awkward orders (review wave 4, B1/B3/B5): Resend while Replace is still
// writing to Beds24, Replace's rotation visible before its Beds24 write ends, and an action that finds the stay's lock
// held for longer than it waits.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { FakeBookingSource } from '#/integrations/fakes/booking-source'
import { hashToken } from '#/platform/crypto/tokens'
import { applyBooking } from './apply-booking'
import {
  CUTOVER_ON,
  NOW,
  ORIGIN,
  SETTINGS,
  applyDeps,
  auditRows,
  cipher,
  db,
  fakeSource,
  SHORT_LOCK_WAIT_MS,
  holdStayLock,
  linksOf,
  newBookingId,
  resetTables,
  snapshot,
  stayIdOf,
} from './beds24-flows.test-support'
import { replaceLink, resendLink } from './link-admin'
import type { LinkAdminDeps } from './link-admin'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const shortWait = (source: LinkAdminDeps['source']): LinkAdminDeps => ({
  ...deps(source),
  lockWaitMs: SHORT_LOCK_WAIT_MS,
})
const deps = (source: LinkAdminDeps['source']): LinkAdminDeps => ({
  db,
  cipher,
  source,
  now: () => NOW,
  settings: {
    cutoverOn: CUTOVER_ON,
    graceDays: SETTINGS.graceDays,
    guestOrigin: ORIGIN,
    stayTimes: SETTINGS.stayTimes,
  },
})

const hashOf = (url: string | undefined): string =>
  hashToken(decodeURIComponent(url?.split('/s/')[1] ?? ''))

async function bookedStay(source: FakeBookingSource): Promise<string> {
  const booking = snapshot({ bookingId: newBookingId() })
  source.seed(booking)
  await applyBooking(booking, 'webhook', applyDeps())
  return stayIdOf(booking.bookingId)
}

async function waitForAdvisoryWaiter(): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const result = await db.execute(
      sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
    )
    if (Number(result.rows[0]?.n) > 0) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('no transaction is waiting for the stay lock')
}

/** A source whose first GUESTLINK write waits for `open` and then ends as `result`; later writes go through. */
function slowFirstWrite(source: FakeBookingSource, result: 'fail' | 'succeed') {
  let open: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  let writing: () => void = () => undefined
  const isWriting = new Promise<void>((resolve) => {
    writing = resolve
  })
  let calls = 0
  const raced: LinkAdminDeps['source'] = {
    getBooking: source.getBooking,
    writeGuestLink: async (input) => {
      calls += 1
      if (calls > 1) return source.writeGuestLink(input)
      writing()
      await gate
      return result === 'fail'
        ? { ok: false, error: { kind: 'network', detail: 'timeout' } }
        : source.writeGuestLink(input)
    },
  }
  return { raced, isWriting, open }
}

describe('Resend while Replace is writing (B1)', () => {
  test("Replace's write fails: Resend writes and returns the NEW link, never the revoked one", async () => {
    const source = fakeSource()
    const stayId = await bookedStay(source)
    const [oldLink] = await linksOf(stayId)
    const { raced, isWriting, open } = slowFirstWrite(source, 'fail')

    const replacing = replaceLink(stayId, deps(raced))
    await isWriting
    const resending = resendLink(stayId, deps(raced))
    await waitForAdvisoryWaiter()
    open()
    const replaced = await replacing
    const resent = await resending

    const links = await linksOf(stayId)
    const newLink = links.find((l) => l.id !== oldLink.id)
    expect(replaced).toMatchObject({ ok: true, value: { written: false } })
    expect(resent).toMatchObject({ ok: true, value: { from: 'beds24' } })
    expect(resent.ok && hashOf(resent.value.url)).toBe(newLink?.tokenHash)
    expect(hashOf(source.writtenLinks().at(-1)?.url)).toBe(newLink?.tokenHash)
    expect(newLink).toMatchObject({ revokedAt: null, writtenAt: NOW })
    expect(links.find((l) => l.id === oldLink.id)?.revokeReason).toBe('rotated')
  })

  test("Replace's write succeeds: Resend reads the new link back", async () => {
    const source = fakeSource()
    const stayId = await bookedStay(source)
    const [oldLink] = await linksOf(stayId)
    const { raced, isWriting, open } = slowFirstWrite(source, 'succeed')

    const replacing = replaceLink(stayId, deps(raced))
    await isWriting
    const resending = resendLink(stayId, deps(raced))
    await waitForAdvisoryWaiter()
    open()
    const replaced = await replacing
    const resent = await resending

    expect(replaced).toMatchObject({ ok: true, value: { written: true } })
    expect(resent).toMatchObject({ ok: true, value: { from: 'beds24' } })
    expect(resent.ok && hashOf(resent.value.url)).not.toBe(oldLink.tokenHash)
    expect(resent.ok && resent.value.url).toBe(
      replaced.ok && replaced.value.url,
    )
    expect(source.writtenLinks()).toHaveLength(1)
  })

  test('a resend is audited with the link id', async () => {
    const source = fakeSource()
    const stayId = await bookedStay(source)
    const [link] = await linksOf(stayId)

    expect(await resendLink(stayId, deps(source))).toMatchObject({ ok: true })

    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'link_resent',
        subjectType: 'guest_link',
        subjectId: link.id,
        details: { linkId: link.id },
      },
    ])
  })
})

describe('Replace commits the rotation before it writes to Beds24 (B5)', () => {
  test('while the Beds24 write runs, the new link is already stored and the old one revoked', async () => {
    const source = fakeSource()
    const stayId = await bookedStay(source)
    const [oldLink] = await linksOf(stayId)
    const { raced, isWriting, open } = slowFirstWrite(source, 'fail')

    const replacing = replaceLink(stayId, deps(raced))
    await isWriting
    const during = await linksOf(stayId) // another connection: sees committed rows only
    open()
    const replaced = await replacing

    expect(during).toHaveLength(2)
    expect(during.find((l) => l.id === oldLink.id)?.revokeReason).toBe(
      'rotated',
    )
    // The failed write is left to the 5-minute write-back: the new link keeps its stored URL.
    expect(replaced).toMatchObject({
      ok: true,
      value: { written: false, writeError: 'network' },
    })
    expect((await linksOf(stayId)).at(-1)).toMatchObject({
      writtenAt: null,
      hasUrl: true,
      writeAttempts: 1,
    })
  })
})

describe('the stay lock held too long (B3)', () => {
  test('Resend and Replace answer busy when the lock wait runs out and change nothing', async () => {
    const source = fakeSource()
    const stayId = await bookedStay(source)
    const before = await linksOf(stayId)
    const lock = await holdStayLock(stayId)

    const [resent, replaced] = await Promise.all([
      resendLink(stayId, shortWait(source)),
      replaceLink(stayId, shortWait(source)),
    ])
    await lock.release()

    expect(resent).toEqual({ ok: false, error: 'busy' })
    expect(replaced).toEqual({ ok: false, error: 'busy' })
    expect(await linksOf(stayId)).toEqual(before)
    expect(source.calls()).toEqual([])
  }, 20_000)
})
