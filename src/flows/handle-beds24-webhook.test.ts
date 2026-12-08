// The webhook's answers for every apply outcome, with apply-booking replaced (the DB test covers the real one).
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { ApplyBookingDeps, ApplyBookingOutcome } from './apply-booking'
import { handleBeds24Webhook } from './handle-beds24-webhook'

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
    onApplied,
  })
}

beforeEach(() => {
  applyBooking.mockReset()
})

describe('handleBeds24Webhook answers', () => {
  test.each<[ApplyBookingOutcome, number]>([
    [{ kind: 'already_recorded' }, 200],
    [{ kind: 'stale' }, 200],
    [
      {
        kind: 'ignored',
        reason: 'unknown_room',
        alertOwner: true,
        bookingId: 42,
      },
      200,
    ],
    [{ kind: 'conflict', reason: 'lost_race' }, 500],
  ])('%o → %i', async (outcome, status) => {
    applyBooking.mockResolvedValue(outcome)
    const response = await send()
    expect(response.status).toBe(status)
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
      onApplied: (_o, snapshot) => {
        seen.push(snapshot.roomId)
      },
    })
    expect(seen).toEqual([761494])
  })

  test('an onApplied that fails still answers 200: the apply is already recorded', async () => {
    applyBooking.mockResolvedValueOnce({ kind: 'stale' })
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const response = await send(() => Promise.reject(new Error('alerts down')))
    stderr.mockRestore()
    expect(response.status).toBe(200)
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
    const deps = { ...applyDeps, source, settings: loadSettings }

    const refused = await handleBeds24Webhook(
      source.webhookRequest(42, 'wrong'),
      deps,
    )
    expect(refused.status).toBe(401)
    expect(loadSettings).not.toHaveBeenCalled()

    const accepted = await handleBeds24Webhook(
      source.webhookRequest(42, SECRET),
      deps,
    )
    expect(accepted.status).toBe(200)
    expect(loadSettings).toHaveBeenCalledTimes(1)
    expect(applyBooking).toHaveBeenCalledWith(
      expect.anything(),
      'webhook',
      expect.objectContaining({ settings }),
    )
  })

  test('settings that cannot be read answer 500, so Beds24 retries', async () => {
    const source = createFakeBookingSource({
      bookings: [booking],
      webhookSecret: SECRET,
    })
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const response = await handleBeds24Webhook(
      source.webhookRequest(42, SECRET),
      {
        ...applyDeps,
        source,
        settings: () => Promise.reject(new Error('db down')),
      },
    )
    stderr.mockRestore()
    expect(response.status).toBe(500)
    expect(applyBooking).not.toHaveBeenCalled()
  })

  test('a thrown apply answers 500 with no details', async () => {
    applyBooking.mockRejectedValue(new Error('secret detail'))
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const response = await send()
    stderr.mockRestore()
    expect(response.status).toBe(500)
    expect(await response.text()).toBe('error')
  })
})
