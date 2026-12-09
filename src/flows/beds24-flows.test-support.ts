// Test support for the Beds24 sync and guest-link flow database tests (*.db.test.ts in this folder): one database
// client, Beds24 snapshots, the settings values the flows take, rows read back with plain SQL (the flows folder may
// not reach module schemas) and a log capture for the "no token or URL in logs" checks. Nothing in the app imports it.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject, vi } from 'vitest'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { FakeBookingSource } from '#/integrations/fakes/booking-source'
import { lockStayLinks } from '#/modules/guest-links'
import type { BookingSnapshot, BookingSource } from '#/modules/stays'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import type { ApplyBookingDeps, ApplyBookingSettings } from './apply-booking'

export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 9) },
})

/** Seeded by migration 0005. */
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const A11_ID = '019b0000-0000-7000-8000-000000000a11'
export const ORIGIN = 'https://stay.example.com'
export const WEBHOOK_SECRET = 'test-webhook-secret'

export const SETTINGS: ApplyBookingSettings = {
  propertyId: 369898,
  rooms: {
    apartments: [
      { id: A10_ID, code: 'A10', beds24RoomId: 761494 },
      { id: A11_ID, code: 'A11', beds24RoomId: 761495 },
    ],
    virtualRoomIds: [761531],
  },
  stayTimes: { checkInTime: '15:00', checkOutTime: '11:00' },
  graceDays: 1,
  guestOrigin: ORIGIN,
  protectHours: 48,
  adminOrigin: 'https://admin.example.test',
  linkFailureUrgentHours: 24,
}

/** A week before the default stay (2027-01-10 → 2027-01-12). */
export const NOW = new Date('2027-01-03T10:00:00Z')
/** 2027-01-13 23:59:59.999 Sofia: one grace day after the default check-out day. */
export const DEFAULT_EXPIRY = new Date('2027-01-13T21:59:59.999Z')

export const at = (iso: string): Date => new Date(iso)
export const minutesAfter = (from: Date, minutes: number): Date =>
  new Date(from.getTime() + minutes * 60_000)

let nextBooking = 90_000_000
export const newBookingId = (): number => (nextBooking += 1)

export function snapshot(over: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return {
    bookingId: 90_000_000,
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
    modifiedAt: at('2027-01-01T10:00:00Z'),
    guestLinkItem: undefined,
    ...over,
  }
}

/** `reader`: what a same-second tie reads Beds24 with (null: no API configured, a tie is a conflict). */
export function applyDeps(
  now: Date = NOW,
  over: Partial<ApplyBookingSettings> = {},
  reader: Pick<BookingSource, 'getBooking'> | null = null,
): ApplyBookingDeps {
  return {
    db,
    cipher,
    now: () => now,
    settings: { ...SETTINGS, ...over },
    reader,
  }
}

/** The lock wait tests use where production waits LOCK_WAIT_MS (5 s): long enough to see a wait, short enough to be quick. */
export const SHORT_LOCK_WAIT_MS = 200

/** Holds the stay's link lock in its own transaction until `release` (an owner action or a Beds24 write in flight). */
export async function holdStayLock(
  stayId: string,
): Promise<{ readonly release: () => Promise<void> }> {
  let release: () => void = () => undefined
  let held: () => void = () => undefined
  const isHeld = new Promise<void>((resolve) => {
    held = resolve
  })
  const holder = db.transaction(async (tx) => {
    await lockStayLinks(tx, stayId)
    held()
    await new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await isHeld
  return {
    release: async () => {
      release()
      await holder
    },
  }
}

export function fakeSource(
  bookings: ReadonlyArray<BookingSnapshot> = [],
): FakeBookingSource {
  return createFakeBookingSource({ bookings, webhookSecret: WEBHOOK_SECRET })
}

export async function resetTables(): Promise<void> {
  await db.execute(
    sql`truncate access_grant, access_point, guest_link, check_in, stay, beds24_event, integration_state, audit_log cascade`,
  )
}

export interface StayRow {
  readonly id: string
  readonly status: string
  readonly arrivalOn: string
  readonly departureOn: string
  readonly numAdult: number
  readonly beds24LinkItemId: number | null
  readonly beds24ModifiedAt: Date
  readonly apartmentId: string | null
}

export async function stayOf(bookingId: number): Promise<StayRow | null> {
  const result = await db.execute(sql`
    select id, status, arrival_on, departure_on, num_adult, beds24_link_item_id, beds24_modified_at, apartment_id
    from stay where beds24_booking_id = ${bookingId}`)
  const row = result.rows.at(0)
  if (row === undefined) return null
  return {
    id: String(row.id),
    status: String(row.status),
    arrivalOn: String(row.arrival_on),
    departureOn: String(row.departure_on),
    numAdult: Number(row.num_adult),
    beds24LinkItemId:
      row.beds24_link_item_id === null ? null : Number(row.beds24_link_item_id),
    beds24ModifiedAt: new Date(String(row.beds24_modified_at)),
    apartmentId: row.apartment_id === null ? null : String(row.apartment_id),
  }
}

export async function stayIdOf(bookingId: number): Promise<string> {
  const row = await stayOf(bookingId)
  if (row === null) throw new Error(`no stay for booking ${bookingId}`)
  return row.id
}

export interface LinkRow {
  readonly id: string
  readonly tokenHash: string
  readonly expiresAt: Date
  readonly revokedAt: Date | null
  readonly revokeReason: string | null
  readonly revokeHeld: boolean
  readonly writtenAt: Date | null
  readonly writeAttempts: number
  readonly lastWriteError: string | null
  readonly hasUrl: boolean
}

const dateOrNull = (value: unknown): Date | null =>
  value === null ? null : new Date(String(value))

/** The stay's links, oldest first. */
export async function linksOf(stayId: string): Promise<readonly LinkRow[]> {
  const result = await db.execute(sql`
    select id, token_hash, expires_at, revoked_at, revoke_reason, revoke_held, written_at, write_attempts,
      last_write_error, url_enc is not null as has_url
    from guest_link where stay_id = ${stayId} order by created_at, id`)
  return result.rows.map((row) => ({
    id: String(row.id),
    tokenHash: String(row.token_hash),
    expiresAt: new Date(String(row.expires_at)),
    revokedAt: dateOrNull(row.revoked_at),
    revokeReason: row.revoke_reason === null ? null : String(row.revoke_reason),
    revokeHeld: row.revoke_held === true,
    writtenAt: dateOrNull(row.written_at),
    writeAttempts: Number(row.write_attempts),
    lastWriteError:
      row.last_write_error === null ? null : String(row.last_write_error),
    hasUrl: row.has_url === true,
  }))
}

export async function onlyLink(stayId: string): Promise<LinkRow> {
  const links = await linksOf(stayId)
  const link = links.at(0)
  if (link === undefined || links.length !== 1) {
    throw new Error(`expected one link, found ${links.length}`)
  }
  return link
}

export async function eventsOf(
  bookingId: number,
): Promise<
  ReadonlyArray<{ readonly outcome: string; readonly source: string }>
> {
  const result = await db.execute(
    sql`select outcome, source from beds24_event where booking_id = ${bookingId} order by received_at, id`,
  )
  return result.rows.map((row) => ({
    outcome: String(row.outcome),
    source: String(row.source),
  }))
}

export async function auditRows(): Promise<
  ReadonlyArray<{
    readonly actor: string
    readonly action: string
    readonly subjectType: string
    readonly subjectId: string
    readonly details: unknown
  }>
> {
  const result = await db.execute(
    sql`select actor, action, subject_type, subject_id, details from audit_log order by at, id`,
  )
  return result.rows.map((row) => ({
    actor: String(row.actor),
    action: String(row.action),
    subjectType: String(row.subject_type),
    subjectId: String(row.subject_id),
    details: row.details,
  }))
}

/**
 * A door code for the stay on a new A10 keypad point, shown to the guest at `shownAt` (so it is protected from 48 h
 * before `startsAt` until `endsAt`). Plain SQL: the flows under test only read grants.
 */
export async function insertShownGrant(
  stayId: string,
  window: { readonly startsAt: Date; readonly endsAt: Date },
  shownAt: Date | null,
): Promise<string> {
  const pointId = newId()
  const grantId = newId()
  await db.execute(sql`
    insert into access_point (id, apartment_id, name, kind, method, provider, provider_device_id, role, show_from)
    values (${pointId}, ${A10_ID}, 'A10 door', 'apartment_door', 'provider_code', 'switchbot', ${`dev-${pointId}`},
      'primary', 'after_check_in')`)
  await db.execute(sql`
    insert into access_grant (id, stay_id, access_point_id, apartment_id, provider_key_name, starts_at, ends_at,
      status, confirmed_at, first_shown_at)
    values (${grantId}, ${stayId}, ${pointId}, ${A10_ID}, ${`aptm-t-${grantId}`}, ${window.startsAt.toISOString()},
      ${window.endsAt.toISOString()}, 'confirmed', ${window.startsAt.toISOString()}, ${shownAt?.toISOString() ?? null})`)
  return grantId
}

/** `links.cutover_on` in the tests: every default stay arrives after it. */
export const CUTOVER_ON = '2026-12-01'

/** Everything written to stdout and stderr while `run` runs (printed nowhere). */
export async function captureLogs(run: () => Promise<void>): Promise<string> {
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const errOut = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  try {
    await run()
    return [...out.mock.calls, ...errOut.mock.calls]
      .map(([chunk]) => String(chunk))
      .join('')
  } finally {
    out.mockRestore()
    errOut.mockRestore()
  }
}
