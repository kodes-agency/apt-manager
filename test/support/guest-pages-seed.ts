// Rows for the guest page e2e tests: stays, links, access points, door codes and settings, written straight into the
// e2e server's throwaway database (plain SQL, like the flows' test support). The server runs on the real clock, so
// every date is relative to today in Sofia.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'vitest'
import {
  getOrCreateCheckIn,
  markCheckInCompleted,
} from '#/modules/check-in/index.server'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { hashToken, newLinkToken } from '#/platform/crypto/tokens'
import { newId } from '#/shared/ids'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { BOOKING_ID_START } from './e2e-booking-ids'
import { A10_ID, insertStay } from './insert-stay'

export const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.from(inject('dataKeyV1'), 'hex') },
})

const DAY_MS = 86_400_000

export const DOOR_CODE = '482915'
export const LOCKBOX_CODE = '7319'
export const NIGHT_PHONE = '+359 888 123 456'
export const ENTRANCE_TEXT = {
  en: 'Ring bell 10 at the green gate.',
  bg: 'Позвънете на звънец 10 при зелената врата.',
}

export const today = (): string => sofiaDateOf(new Date())
export const inDays = (n: number): string => addDays(today(), n)

export async function clearGuestData(): Promise<void> {
  await db.execute(
    sql`truncate alert, access_grant, access_point, guest_link, check_in, stay, audit_log, setting cascade`,
  )
}

export async function putSetting(key: string, value: unknown): Promise<void> {
  await db.execute(sql`
    insert into setting (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}

let bookingId = BOOKING_ID_START.guestPagesSeed

export interface SeededStay {
  readonly stayId: string
  /** The secret link token: never print it. */
  readonly token: string
}

export async function seedStay(
  over: {
    readonly arrivalIn: number
    readonly departureIn: number
    readonly apartmentId?: string | null
    readonly status?: 'confirmed' | 'cancelled'
    readonly held?: boolean
    readonly revoked?: boolean
    readonly checkedIn?: boolean
    /** The booking channel; Airbnb when not given. */
    readonly channel?: 'airbnb' | 'booking' | 'vrbo' | 'direct' | 'other'
    /** The owner's check-out time override (the instant); the settings time when not given. */
    readonly checkOutAt?: Date
  } = { arrivalIn: 0, departureIn: 2 },
): Promise<SeededStay> {
  const token = newLinkToken()
  bookingId += 1
  const status = over.status ?? 'confirmed'
  const { id: stayId } = await insertStay(db, {
    beds24BookingId: bookingId,
    apartmentId: over.apartmentId === undefined ? A10_ID : over.apartmentId,
    status,
    arrivalOn: inDays(over.arrivalIn),
    departureOn: inDays(over.departureIn),
    channel: over.channel,
    checkOutAt: over.checkOutAt,
    timesOverridden: over.checkOutAt === undefined ? undefined : true,
  })
  await db.execute(sql`
    insert into guest_link (id, stay_id, token_hash, expires_at, revoke_held, revoked_at, revoke_reason)
    values (${newId()}, ${stayId}, ${hashToken(token)}, ${new Date(Date.now() + 30 * DAY_MS).toISOString()},
      ${over.held ?? false}, ${over.revoked ? new Date().toISOString() : null},
      ${over.revoked ? 'rotated' : null})`)
  if (over.checkedIn) {
    const checkIn = await getOrCreateCheckIn(db, stayId, { locale: 'en' })
    await markCheckInCompleted(db, checkIn.id, {
      completedBy: 'guest',
      at: new Date(),
    })
  }
  return { stayId, token }
}

export interface PointOptions {
  readonly apartmentId?: string | null
  readonly name: string
  readonly kind: string
  readonly method: 'provider_code' | 'static_code' | 'instructions'
  readonly role?: 'primary' | 'fallback'
  readonly showFrom?: 'always' | 'after_check_in' | 'arrival_day'
  readonly staticCode?: string
  readonly instructions?: { readonly en: string; readonly bg: string }
  readonly sortOrder: number
}

export async function seedPoint(options: PointOptions): Promise<string> {
  const id = newId()
  const staticCodeEnc =
    options.staticCode === undefined
      ? null
      : cipher.encrypt(
          { table: 'access_point', column: 'static_code_enc', rowId: id },
          JSON.stringify(options.staticCode),
        )
  const apartmentId =
    options.apartmentId === undefined ? A10_ID : options.apartmentId
  const isProvider = options.method === 'provider_code'
  await db.execute(sql`
    insert into access_point (id, apartment_id, name, kind, method, provider, provider_device_id, static_code_enc,
      instructions, role, show_from, sort_order)
    values (${id}, ${apartmentId}, ${options.name}, ${options.kind}, ${options.method},
      ${isProvider ? 'switchbot' : null}, ${isProvider ? 'AABBCCDDEE10' : null}, ${staticCodeEnc},
      ${options.instructions === undefined ? null : JSON.stringify(options.instructions)}::jsonb,
      ${options.role ?? 'primary'}, ${options.showFrom ?? 'after_check_in'}, ${options.sortOrder})`)
  return id
}

/** The apartment's three points: the shared entrance text, the door with its code, and the shared lockbox. */
export async function seedStandardPoints(): Promise<{
  readonly door: string
}> {
  await seedPoint({
    apartmentId: null,
    name: 'Building entrance',
    kind: 'building_entrance',
    method: 'instructions',
    showFrom: 'always',
    instructions: ENTRANCE_TEXT,
    sortOrder: 1,
  })
  const door = await seedPoint({
    name: 'Apartment door',
    kind: 'apartment_door',
    method: 'provider_code',
    sortOrder: 10,
  })
  await seedPoint({
    apartmentId: null,
    name: 'Lockbox',
    kind: 'lockbox',
    method: 'static_code',
    role: 'fallback',
    staticCode: LOCKBOX_CODE,
    instructions: { en: 'Grey box by the gate.', bg: 'Сива кутия до портата.' },
    sortOrder: 20,
  })
  return { door }
}

/** A confirmed grant for the door whose window covers `now`; `replaces` marks it as the replacement of another. */
export async function seedGrant(options: {
  readonly stayId: string
  readonly accessPointId: string
  readonly pin: string
  readonly status?: 'confirmed' | 'revoked'
  readonly firstShownAt?: Date | null
  readonly replacesGrantId?: string | null
}): Promise<string> {
  const id = newId()
  const pinEnc = cipher.encrypt(
    { table: 'access_grant', column: 'pin_enc', rowId: id },
    JSON.stringify(options.pin),
  )
  const status = options.status ?? 'confirmed'
  await db.execute(sql`
    insert into access_grant (id, stay_id, access_point_id, apartment_id, replaces_grant_id, provider_key_name,
      pin_enc, starts_at, ends_at, status, confirmed_at, first_shown_at, revoked_at, revoke_reason)
    values (${id}, ${options.stayId}, ${options.accessPointId}, ${A10_ID}, ${options.replacesGrantId ?? null},
      ${`e2e-${id}`}, ${pinEnc}, ${new Date(Date.now() - DAY_MS).toISOString()},
      ${new Date(Date.now() + 2 * DAY_MS).toISOString()}, ${status}, now(),
      ${options.firstShownAt?.toISOString() ?? null},
      ${status === 'revoked' ? new Date().toISOString() : null},
      ${status === 'revoked' ? 'new_code' : null})`)
  return id
}

/**
 * How many alerts of one kind are open. Counts only that kind: the server's 5-minute checks run during the suite
 * and may raise their own alerts (an ЕСТИ reminder, for example) at any moment.
 */
export async function countOpenAlerts(kind: string): Promise<number> {
  const result = await db.execute(
    sql`select count(*)::int as n from alert where resolved_at is null and kind = ${kind}`,
  )
  return Number(result.rows[0]?.n ?? 0)
}

export async function auditActions(): Promise<string[]> {
  const result = await db.execute(
    sql`select action from audit_log order by at, id`,
  )
  return result.rows.map((row) => String(row.action))
}
