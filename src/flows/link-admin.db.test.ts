// Owner "resend link" and "replace link" against a real Postgres and the fake booking source, including Replace
// racing the 5-minute write-back.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { FakeBookingSource } from '#/integrations/fakes/booking-source'
import { hashToken } from '#/platform/crypto/tokens'
import type { BookingSnapshot } from '#/modules/stays'
import { applyBooking } from './apply-booking'
import {
  CUTOVER_ON,
  NOW,
  ORIGIN,
  SETTINGS,
  applyDeps,
  auditRows,
  captureLogs,
  cipher,
  db,
  fakeSource,
  linksOf,
  minutesAfter,
  newBookingId,
  onlyLink,
  resetTables,
  snapshot,
  stayIdOf,
} from './beds24-flows.test-support'
import { replaceLink, resendLink } from './link-admin'
import type { LinkAdminDeps } from './link-admin'
import { writeBackLinks } from './write-back-links'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const deps = (
  source: LinkAdminDeps['source'],
  now: Date = NOW,
  cutoverOn: string | null = CUTOVER_ON,
): LinkAdminDeps => ({
  db,
  cipher,
  source,
  now: () => now,
  settings: {
    cutoverOn,
    graceDays: SETTINGS.graceDays,
    guestOrigin: ORIGIN,
    stayTimes: SETTINGS.stayTimes,
  },
})

async function bookedStay(
  source: FakeBookingSource,
  over: Partial<BookingSnapshot> = {},
): Promise<{ readonly bookingId: number; readonly stayId: string }> {
  const booking = snapshot({ bookingId: newBookingId(), ...over })
  source.seed(booking)
  await applyBooking(booking, 'webhook', applyDeps())
  return {
    bookingId: booking.bookingId,
    stayId: await stayIdOf(booking.bookingId),
  }
}

async function writtenStay(source: FakeBookingSource) {
  const stay = await bookedStay(source)
  await writeBackLinks({
    db,
    cipher,
    source,
    now: () => NOW,
    settings: { cutoverOn: CUTOVER_ON, stayTimes: SETTINGS.stayTimes },
  })
  const url = source.writtenLinks().at(-1)?.url ?? ''
  return { ...stay, url }
}

const tokenOf = (url: string): string =>
  decodeURIComponent(url.split('/s/')[1] ?? '')

describe('resendLink', () => {
  test('reads the written link back from Beds24 and gives the ready messages', async () => {
    const source = fakeSource()
    const { stayId, url } = await writtenStay(source)
    const before = await onlyLink(stayId)

    const result = await resendLink(stayId, deps(source))

    expect(result).toEqual({
      ok: true,
      value: {
        url,
        from: 'beds24',
        messages: {
          en: expect.stringContaining(url),
          bg: expect.stringContaining(url),
        },
      },
    })
    expect(hashToken(tokenOf(url))).toBe(before.tokenHash)
    expect(await onlyLink(stayId)).toEqual(before)
    expect((await auditRows()).map((r) => r.action)).toEqual(['link_resent'])
  })

  test('an item holding another link is refused (use Replace)', async () => {
    const source = fakeSource()
    const { bookingId, stayId } = await writtenStay(source)
    const booking = source.bookings().find((b) => b.bookingId === bookingId)
    if (booking?.guestLinkItem == null) throw new Error('not written')
    source.seed({
      ...booking,
      guestLinkItem: { ...booking.guestLinkItem, text: `${ORIGIN}/s/other` },
    })
    expect(await resendLink(stayId, deps(source))).toEqual({
      ok: false,
      error: 'not_current_link',
    })
  })

  test('Beds24 unreachable is a result, not a throw', async () => {
    const source = fakeSource()
    const { stayId } = await writtenStay(source)
    source.failNext('getBooking', { kind: 'network', detail: 'timeout' })
    expect(await resendLink(stayId, deps(source))).toEqual({
      ok: false,
      error: 'beds24_unavailable',
    })
  })

  test('a link not written yet is written now, then read back', async () => {
    const source = fakeSource()
    const { stayId } = await bookedStay(source)

    const result = await resendLink(stayId, deps(source))

    expect(result.ok && result.value.from).toBe('beds24')
    expect(source.writtenLinks()).toHaveLength(1)
    expect(await onlyLink(stayId)).toMatchObject({ writtenAt: NOW })
  })

  test('in the shadow week the app shows its own stored link and writes nothing', async () => {
    const source = fakeSource()
    const { stayId } = await bookedStay(source)
    const result = await resendLink(stayId, deps(source, NOW, null))
    expect(result.ok && result.value.from).toBe('app')
    expect(result.ok && result.value.url.startsWith(`${ORIGIN}/s/`)).toBe(true)
    expect(source.calls()).toEqual([])
  })

  test('a cancelled stay has no link to resend', async () => {
    const source = fakeSource()
    const { bookingId, stayId } = await bookedStay(source)
    await applyBooking(
      snapshot({
        bookingId,
        status: 'cancelled',
        modifiedAt: minutesAfter(snapshot().modifiedAt, 5),
      }),
      'webhook',
      applyDeps(),
    )
    expect(await resendLink(stayId, deps(source))).toEqual({
      ok: false,
      error: 'no_active_link',
    })
  })
})

describe('replaceLink', () => {
  test('rotates the token, updates the same Beds24 item and audits both rows', async () => {
    const source = fakeSource()
    const { stayId, url: oldUrl } = await writtenStay(source)
    const old = await onlyLink(stayId)
    const later = minutesAfter(NOW, 30)

    const result = await replaceLink(stayId, deps(source, later))

    if (!result.ok) throw new Error(result.error)
    expect(result.value).toMatchObject({ written: true, writeError: null })
    expect(result.value.url).not.toBe(oldUrl)
    const links = await linksOf(stayId)
    const revoked = links.at(0)
    const current = links.at(1)
    expect(revoked).toMatchObject({ id: old.id, revokeReason: 'rotated' })
    expect(current).toMatchObject({
      tokenHash: hashToken(tokenOf(result.value.url)),
      writtenAt: later,
      hasUrl: false,
    })
    const writes = source.writtenLinks()
    expect(writes).toHaveLength(2)
    expect(writes[1]).toMatchObject({
      infoItemId: writes[0]?.infoItemId,
      created: false,
      url: result.value.url,
    })
    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'link_revoked',
        subjectType: 'guest_link',
        subjectId: old.id,
        details: { linkId: old.id, reason: 'rotated' },
      },
      {
        actor: 'owner',
        action: 'link_replaced',
        subjectType: 'guest_link',
        subjectId: current?.id,
        details: { linkId: current?.id, previousLinkId: old.id },
      },
    ])
  })

  test('a failed write keeps the replacement; the write-back writes it later', async () => {
    const source = fakeSource()
    const { stayId } = await writtenStay(source)
    source.failNext('writeGuestLink', { kind: 'rate_limited', detail: '429' })

    const result = await replaceLink(stayId, deps(source))

    expect(result).toMatchObject({
      ok: true,
      value: { written: false, writeError: 'rate_limited' },
    })
    expect((await linksOf(stayId)).at(-1)).toMatchObject({
      writtenAt: null,
      writeAttempts: 1,
      hasUrl: true,
    })
    const run = await writeBackLinks({
      db,
      cipher,
      source,
      now: () => minutesAfter(NOW, 5),
      settings: { cutoverOn: CUTOVER_ON, stayTimes: SETTINGS.stayTimes },
    })
    expect(run.counts).toMatchObject({ written: 1 })
  })

  test('refused without an active link, and for a stay that does not exist', async () => {
    const source = fakeSource()
    const { stayId } = await bookedStay(source, { status: 'request' })
    expect(await replaceLink(stayId, deps(source))).toEqual({
      ok: false,
      error: 'no_link',
    })
    expect(
      await replaceLink('019b0000-0000-7000-8000-00000000ffff', deps(source)),
    ).toEqual({ ok: false, error: 'stay_not_found' })
    expect(await auditRows()).toEqual([])
  })

  test('the write-back job skips the stay while Replace holds it, and writes the others', async () => {
    const source = fakeSource()
    // Both links still wait for their write (e.g. after failures), so the job lists both.
    const replaced = await bookedStay(source)
    const other = await bookedStay(source)
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    let replaceWriting: () => void = () => undefined
    const isWriting = new Promise<void>((resolve) => {
      replaceWriting = resolve
    })
    const slowSource: LinkAdminDeps['source'] = {
      getBooking: source.getBooking,
      writeGuestLink: async (input) => {
        replaceWriting()
        await gate
        return source.writeGuestLink(input)
      },
    }

    const replacing = replaceLink(replaced.stayId, deps(slowSource))
    await isWriting
    const run = await writeBackLinks({
      db,
      cipher,
      source,
      now: () => NOW,
      settings: { cutoverOn: CUTOVER_ON, stayTimes: SETTINGS.stayTimes },
    })
    open()
    const result = await replacing

    expect(run.counts).toMatchObject({ written: 1, skippedLocked: 1 })
    expect(await onlyLink(other.stayId)).toMatchObject({ writtenAt: NOW })
    expect(result).toMatchObject({ ok: true, value: { written: true } })
    // Only the replacement reached Beds24 for that booking: the job never wrote the old link.
    const ofReplaced = source
      .writtenLinks()
      .filter((w) => w.bookingId === replaced.bookingId)
    expect(ofReplaced).toEqual([
      expect.objectContaining({
        created: true,
        url: result.ok ? result.value.url : '',
      }),
    ])
    expect((await linksOf(replaced.stayId)).map((l) => l.revokeReason)).toEqual(
      ['rotated', null],
    )
  })

  test('logs never hold the old or new token, or the link', async () => {
    const source = fakeSource()
    const { stayId, url: oldUrl } = await writtenStay(source)
    let newUrl = ''
    const logs = await captureLogs(async () => {
      const result = await replaceLink(stayId, deps(source))
      newUrl = result.ok ? result.value.url : ''
      await resendLink(stayId, deps(source))
    })
    expect(newUrl).not.toBe('')
    expect(logs).not.toContain(tokenOf(oldUrl))
    expect(logs).not.toContain(tokenOf(newUrl))
    expect(logs).not.toContain(ORIGIN)
  })
})
