// Test support for the scheduled-job database tests: services built from fakes and a fixed clock (what container.ts
// builds from env in production), settings rows, `last_success` reads and a recording fetch for the healthcheck
// ping. Builds on the door-code and alert test support (same throwaway database). Nothing in the app imports it.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { createEstiCsvChannel } from '#/integrations/esti-csv'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import type { FakeAccessProvider } from '#/integrations/fakes/access-provider'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { FakeBookingSource } from '#/integrations/fakes/booking-source'
import { createFakeGuestMessenger } from '#/integrations/fakes/guest-messenger'
import type { FakeGuestMessenger } from '#/integrations/fakes/guest-messenger'
import { createFakeNotifier } from '#/integrations/fakes/notifier'
import type { FakeNotifier } from '#/integrations/fakes/notifier'
import { pingHealthcheck } from '#/integrations/healthcheck'
import type { JobName } from '#/modules/alerts'
import type { BookingSnapshot } from '#/modules/stays'
import { cipher, db, PREFIX } from '../access-flows.test-support'
import { readStateValue } from '#/platform/state/integration-state'
import { jobLastSuccessKey } from '../run-alert-checks'
import type { AppServices } from '../services'

export const ADMIN_ORIGIN = 'https://admin.example.test'
export const GUEST_ORIGIN = 'https://stay.example.test'
export const WEBHOOK_SECRET = 'test-webhook-secret'
export const PING_URL = 'https://hc.example.test/ping/check-id'
/** A SwitchBot-shaped device id (12 upper-case hex digits), so device alerts are not dropped. */
export const KEYPAD_A10 = 'AABBCCDDEE10'
/** The ЕСТИ row-hash key; the same bytes as HASH_KEY in esti-flows.test-support.ts, so the two agree on hashes. */
const ROW_HASH_KEY = new Uint8Array(32).fill(9)

export async function resetJobTables(): Promise<void> {
  await resetDatabase(db)
}

/** Stores a setting with plain SQL (the flows folder may not reach the settings table through its schema). */
export async function putSetting(key: string, value: unknown): Promise<void> {
  await db.execute(sql`
    insert into setting (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}

export async function putStayTimes(): Promise<void> {
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
}

/** The owner has not set the usual check-in and check-out times yet. */
export async function clearStayTimes(): Promise<void> {
  await db.execute(sql`
    delete from setting where key in ('stay.check_in_time', 'stay.check_out_time')`)
}

const lastSuccessSchema = z.object({ at: z.string() })

export async function lastSuccess(job: JobName): Promise<string | null> {
  const value = await readStateValue(
    db,
    jobLastSuccessKey(job),
    lastSuccessSchema,
  )
  return value?.at ?? null
}

export interface PingRecorder {
  readonly fetchImpl: typeof fetch
  readonly urls: () => readonly string[]
}

/** A fetch that answers 200 and records the URLs it was asked for (never reaches the network). */
export function recordingFetch(status = 200): PingRecorder {
  let urls: readonly string[] = []
  const fetchImpl: typeof fetch = (input) => {
    const url =
      input instanceof URL
        ? input.href
        : typeof input === 'string'
          ? input
          : input.url
    urls = [...urls, url]
    return Promise.resolve(new Response('OK', { status }))
  }
  return { fetchImpl, urls: () => urls }
}

export interface TestServices {
  readonly services: AppServices
  readonly provider: FakeAccessProvider
  readonly source: FakeBookingSource
  readonly messenger: FakeGuestMessenger
  readonly telegram: FakeNotifier
  readonly email: FakeNotifier
  readonly ping: PingRecorder
}

/** Every integration configured with a fake; `over` replaces parts (null = not configured). */
export function testServices(
  now: Date,
  over: Partial<AppServices> = {},
  provider: FakeAccessProvider = createFakeAccessProvider({
    keypads: { [KEYPAD_A10]: [] },
  }),
): TestServices {
  const source = createFakeBookingSource({ webhookSecret: WEBHOOK_SECRET })
  const messenger = createFakeGuestMessenger()
  const telegram = createFakeNotifier('telegram')
  const email = createFakeNotifier('email')
  const ping = recordingFetch()
  const services: AppServices = {
    db,
    cipher,
    now: () => now,
    adminOrigin: ADMIN_ORIGIN,
    guestOrigin: GUEST_ORIGIN,
    webhookParser: source,
    bookingSource: () => source,
    guestMessenger: messenger,
    access: {
      openRun: () => ({
        provider,
        callCount: () => ({ day: now.toISOString().slice(0, 10), calls: 0 }),
      }),
      prefix: PREFIX,
      dailyCallLimit: 10_000,
      cleanupEnabled: false,
    },
    notifiers: { telegram, email },
    pingHealthcheck: () =>
      pingHealthcheck({ url: PING_URL, fetchImpl: ping.fetchImpl }),
    estiChannel: createEstiCsvChannel(),
    rowHashKey: ROW_HASH_KEY,
    beds24WritesEnabled: true,
    isProduction: false,
    doorCodesEnabled: true,
    guestMessagesEnabled: true,
    ...over,
  }
  return { services, provider, source, messenger, telegram, email, ping }
}

let nextBooking = 93_000_000
export const newBookingId = (): number => (nextBooking += 1)

/** A Beds24 booking for property 369898, A10 (room 761494), 2027-01-10 → 2027-01-12. */
export function bookingSnapshot(
  over: Partial<BookingSnapshot> = {},
): BookingSnapshot {
  return {
    bookingId: newBookingId(),
    masterId: null,
    propertyId: 369898,
    roomId: 761494,
    status: 'confirmed',
    subStatus: null,
    arrival: '2027-01-10',
    departure: '2027-01-12',
    numAdult: 2,
    numChild: 0,
    leadName: 'Ivan Petrov',
    channel: 'airbnb',
    otaReference: null,
    modifiedAt: new Date('2027-01-01T10:00:00Z'),
    guestLinkItem: undefined,
    ...over,
  }
}

export async function stayIdOfBooking(
  bookingId: number,
): Promise<string | null> {
  const result = await db.execute(
    sql`select id from stay where beds24_booking_id = ${bookingId}`,
  )
  const row = result.rows.at(0)
  return row === undefined ? null : String(row.id)
}
