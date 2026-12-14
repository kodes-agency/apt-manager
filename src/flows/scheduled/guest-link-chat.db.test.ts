// Exercise the actual handoff from an imported stay to both callers of the link writer.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { captureLogs, db } from '../access-flows.test-support'
import { every5Minutes } from './every-5-minutes'
import { pullJob } from './pull-job'
import { afterBookingChange } from './run-now'
import {
  bookingSnapshot,
  putSetting,
  putStayTimes,
  resetJobTables,
  stayIdOfBooking,
  testServices,
} from './jobs.test-support'

const now = new Date('2027-01-03T10:00:00Z')
beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
  await putSetting('links.cutover_on', '2027-01-10')
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

const noRetry = () => {
  throw new Error('unexpected scheduled retry')
}

async function setup(writes = true) {
  const t = testServices(now, {
    isProduction: writes,
    guestLinkChatEnabled: true,
    beds24WritesEnabled: writes,
  })
  const booking = bookingSnapshot({ status: 'new' })
  t.source.seed(booking)
  expect(await pullJob(t.services)).toBe('ok')
  const stayId = await stayIdOfBooking(booking.bookingId)
  if (stayId === null) throw new Error('missing test stay')
  return { ...t, booking, stayId }
}

describe('direct guest links in the existing booking pipeline', () => {
  test('the webhook follow-up and scheduled run send just once, without an early door message or a logged URL', async () => {
    const t = await setup()
    const logs = await captureLogs(async () => {
      await afterBookingChange(t.services, t.stayId, noRetry)
      expect(t.source.linkMessages()).toEqual([t.booking.bookingId])
      expect((await every5Minutes(t.services)).clean).toBe(true)
    })
    expect(t.source.writtenLinks()).toHaveLength(1)
    expect(t.source.linkMessages()).toEqual([t.booking.bookingId])
    expect(t.messenger.attempts).toBe(0)
    expect(logs).not.toContain('/s/')
  })
  test('the settings pause holds both paths, then the pending link goes through on resume', async () => {
    const t = await setup()
    await putSetting('automation.guest_messages_paused', true)
    await afterBookingChange(t.services, t.stayId, noRetry)
    expect((await every5Minutes(t.services)).steps.writeBackLinks).toBe(
      'paused',
    )
    expect(t.source.writtenLinks()).toHaveLength(0)
    await putSetting('automation.guest_messages_paused', false)
    await every5Minutes(t.services)
    expect(t.source.linkMessages()).toEqual([t.booking.bookingId])
  })
  test('staging cannot send even with a date and a chat flag', async () => {
    const t = await setup(false)
    await afterBookingChange(t.services, t.stayId, noRetry)
    expect((await every5Minutes(t.services)).steps.writeBackLinks).toBe(
      'skipped',
    )
    expect(t.source.linkMessages()).toHaveLength(0)
    expect(t.source.writtenLinks()).toHaveLength(0)
  })
})
