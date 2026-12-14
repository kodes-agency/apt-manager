// The webhook's results for every apply outcome (the route maps them to HTTP), with apply-booking replaced (the DB test covers the real one).
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { ApplyBookingDeps, ApplyBookingOutcome } from './apply-booking'
import { handleBeds24Webhook } from './handle-beds24-webhook'
import type { Beds24WebhookResult } from './handle-beds24-webhook'

const applyBooking = vi.hoisted(() => vi.fn())
vi.mock('./apply-booking', () => ({ applyBooking }))

const SECRET = 'unit-secret'
const booking = {
  bookingId: 42,
  masterId: null,
  propertyId: 369898,
  roomId: 761494,
  status: 'confirmed',
  subStatus: null,
  arrival: '2027-01-10',
  departure: '2027-01-12',
  numAdult: 2,
  numChild: 0,
  leadName: null,
  channel: 'airbnb',
  otaReference: null,
  modifiedAt: new Date('2027-01-01T10:00:00Z'),
  guestLinkItem: undefined,
} as const
// The flow passes deps through to applyBooking untouched, so an empty stand-in is enough here.
const applyDeps = {} as unknown as ApplyBookingDeps

function send(onApplied?: (o: ApplyBookingOutcome) => void | Promise<void>) {
  const source = createFakeBookingSource({
    bookings: [booking],
    webhookSecret: SECRET,
  })
  return handleBeds24Webhook(source.webhookRequest(42, SECRET), {
    ...applyDeps,
    source,
    reader: source,
    onApplied,
  })
}

beforeEach(() => {
  applyBooking.mockReset()
})

describe('handleBeds24Webhook results', () => {
  test.each<[ApplyBookingOutcome, Beds24WebhookResult['kind']]>([
    [{ kind: 'already_recorded' }, 'accepted'],
    [{ kind: 'stale' }, 'accepted'],
    [
      {
        kind: 'ignored',
        reason: 'unknown_room',
        alertOwner: true,
        bookingId: 42,
      },
      'accepted',
    ],
    [{ kind: 'conflict', reason: 'lost_race' }, 'retry_later'],
  ])('%o → %s', async (outcome, kind) => {
    applyBooking.mockResolvedValue(outcome)
    const result = await send()
    expect(result).toEqual({ kind })
    expect(applyBooking).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: 42 }),
      'webhook',
      expect.anything(),
    )
  })

  test('hands the outcome to onApplied (for the owner alerts), not on a conflict', async () => {
    const seen: ApplyBookingOutcome[] = []
    applyBooking.mockResolvedValueOnce({ kind: 'stale' })
    await send((o) => {
      seen.push(o)
    })
    applyBooking.mockResolvedValueOnce({
      kind: 'conflict',
      reason: 'lost_race',
    })
    await send((o) => {
      seen.push(o)
    })
    expect(seen).toEqual([{ kind: 'stale' }])
  })

  test('passes the snapshot to onApplied too (the room id of an unknown room)', async () => {
    applyBooking.mockResolvedValueOnce({ kind: 'stale' })
    const seen: unknown[] = []
    const source = createFakeBookingSource({
      bookings: [booking],
      webhookSecret: SECRET,
    })
    await handleBeds24Webhook(source.webhookRequest(42, SECRET), {
      ...applyDeps,
      source,
      reader: source,
      onApplied: (_o, snapshot) => {
        seen.push(snapshot.roomId)
      },
    })
    expect(seen).toEqual([761494])
  })

  test('an onApplied that fails is still accepted: the apply is already recorded', async () => {
    applyBooking.mockResolvedValueOnce({ kind: 'stale' })
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const result = await send(() => Promise.reject(new Error('alerts down')))
    stderr.mockRestore()
    expect(result).toEqual({ kind: 'accepted' })
  })

  test('settings given as a loader are read only once the secret and body are accepted', async () => {
    applyBooking.mockResolvedValue({ kind: 'stale' })
    const settings = {
      propertyId: 369898,
    } as unknown as ApplyBookingDeps['settings']
    const loadSettings = vi.fn(() => Promise.resolve(settings))
    const source = createFakeBookingSource({
      bookings: [booking],
      webhookSecret: SECRET,
    })
    const deps = {
      ...applyDeps,
      source,
      reader: source,
      settings: loadSettings,
    }

    const refused = await handleBeds24Webhook(
      source.webhookRequest(42, 'wrong'),
      deps,
    )
    expect(refused).toEqual({ kind: 'unauthorized' })
    expect(loadSettings).not.toHaveBeenCalled()

    const accepted = await handleBeds24Webhook(
      source.webhookRequest(42, SECRET),
      deps,
    )
    expect(accepted).toEqual({ kind: 'accepted' })
    expect(loadSettings).toHaveBeenCalledTimes(1)
    expect(applyBooking).toHaveBeenCalledWith(
      expect.anything(),
      'webhook',
      expect.objectContaining({ settings }),
    )
  })

  test('settings that cannot be read ask Beds24 to retry', async () => {
    const source = createFakeBookingSource({
      bookings: [booking],
      webhookSecret: SECRET,
    })
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const result = await handleBeds24Webhook(
      source.webhookRequest(42, SECRET),
      {
        ...applyDeps,
        source,
        reader: source,
        settings: () => Promise.reject(new Error('db down')),
      },
    )
    stderr.mockRestore()
    expect(result).toEqual({ kind: 'retry_later' })
    expect(applyBooking).not.toHaveBeenCalled()
  })

  test('a thrown apply asks Beds24 to retry, with no details', async () => {
    applyBooking.mockRejectedValue(new Error('secret detail'))
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const result = await send()
    stderr.mockRestore()
    expect(result).toEqual({ kind: 'retry_later' })
  })
})
