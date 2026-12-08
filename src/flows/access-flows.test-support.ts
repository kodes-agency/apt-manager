// Test support for the door-code flow database tests (*.db.test.ts in this folder): rows written with plain SQL (the
// flows folder may not reach module schemas), settings, and a log capture for the "no PIN in logs" checks. Test
// support only; nothing in the app imports this file.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject, vi } from 'vitest'
import type { AccessProvider, AccessSettings, Grant } from '#/modules/access'
import { loadGrantsForStay } from '#/modules/access'
import {
  getOrCreateCheckIn,
  markCheckInCompleted,
  markCheckInReleased,
} from '#/modules/check-in'
import type { StayTimeSettings } from '#/modules/stays'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import { reconcileAccess } from './reconcile-access'
import type { ReconcileAccessDeps } from './reconcile-access'

export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})

/** Seeded by migration 0005. */
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const A11_ID = '019b0000-0000-7000-8000-000000000a11'
export const DEV_A10 = 'dev-a10'
export const DEV_A11 = 'dev-a11'
export const PREFIX = 'aptm-t-'

export const SETTINGS: AccessSettings = {
  leadHours: 48,
  alertHours: 24,
  lateAlertMinutes: 15,
  protectHours: 48,
  deleteAttempts: 3,
  pinLength: 6,
}
export const TIMES: StayTimeSettings = {
  checkInTime: '15:00',
  checkOutTime: '11:00',
}

/** Check-in 2027-01-10 15:00 Sofia (13:00Z), check-out 2027-01-12 11:00 Sofia (09:00Z). */
export const CHECK_IN = new Date('2027-01-10T13:00:00Z')
export const CHECK_OUT = new Date('2027-01-12T09:00:00Z')
/** A day before check-in: inside the 48 h lead. */
export const DAY_BEFORE = new Date('2027-01-09T12:00:00Z')

export const minutesAfter = (from: Date, minutes: number): Date =>
  new Date(from.getTime() + minutes * 60_000)

export async function resetTables(): Promise<void> {
  await db.execute(
    sql`truncate access_grant, access_point, guest_link, check_in, stay, integration_state, audit_log cascade`,
  )
}

let bookingId = 81_000_000

export interface StayOver {
  readonly apartmentId?: string | null
  readonly status?: 'confirmed' | 'pending' | 'cancelled'
  readonly arrivalOn?: string
  readonly departureOn?: string
  readonly checkOutAt?: Date | null
}

export async function insertStay(over: StayOver = {}): Promise<{
  readonly id: string
  readonly bookingId: number
}> {
  const id = newId()
  bookingId += 1
  const apartmentId = over.apartmentId === undefined ? A10_ID : over.apartmentId
  const status = over.status ?? 'confirmed'
  const overridden = over.checkOutAt !== undefined && over.checkOutAt !== null
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, check_out_at, times_overridden, beds24_modified_at, last_synced_at)
    values (${id}, ${bookingId}, 761494, ${apartmentId}, ${status},
      ${status === 'cancelled' ? 'cancelled' : 'confirmed'}, 'airbnb',
      ${over.arrivalOn ?? '2027-01-10'}, ${over.departureOn ?? '2027-01-12'},
      ${over.checkOutAt ? over.checkOutAt.toISOString() : null}, ${overridden},
      now(), now())`)
  return { id, bookingId }
}

export async function updateStay(
  id: string,
  change: {
    readonly status?: 'confirmed' | 'cancelled'
    readonly departureOn?: string
    readonly checkOutAt?: Date
  },
): Promise<void> {
  if (change.status !== undefined) {
    await db.execute(
      sql`update stay set status = ${change.status}, beds24_status = ${change.status} where id = ${id}`,
    )
  }
  if (change.departureOn !== undefined) {
    await db.execute(
      sql`update stay set departure_on = ${change.departureOn} where id = ${id}`,
    )
  }
  if (change.checkOutAt !== undefined) {
    await db.execute(
      sql`update stay set check_out_at = ${change.checkOutAt.toISOString()}, times_overridden = true where id = ${id}`,
    )
  }
}

export interface PointOver {
  readonly apartmentId?: string | null
  readonly name?: string
  readonly kind?: string
  readonly method?: 'provider_code' | 'static_code' | 'instructions'
  readonly deviceId?: string | null
  readonly role?: 'primary' | 'fallback'
  readonly showFrom?: 'always' | 'after_check_in' | 'arrival_day'
  readonly staticCode?: string
  readonly instructions?: { readonly en: string; readonly bg: string }
  readonly sortOrder?: number
}

export async function insertPoint(over: PointOver = {}): Promise<string> {
  const id = newId()
  const method = over.method ?? 'provider_code'
  const staticCodeEnc =
    over.staticCode === undefined
      ? null
      : cipher.encrypt(
          { table: 'access_point', column: 'static_code_enc', rowId: id },
          JSON.stringify(over.staticCode),
        )
  await db.execute(sql`
    insert into access_point (id, apartment_id, name, kind, method, provider, provider_device_id, static_code_enc,
      instructions, role, show_from, sort_order)
    values (${id}, ${over.apartmentId === undefined ? A10_ID : over.apartmentId}, ${over.name ?? 'A10 door'},
      ${over.kind ?? 'apartment_door'}, ${method}, ${method === 'provider_code' ? 'switchbot' : null},
      ${method === 'provider_code' ? (over.deviceId === undefined ? DEV_A10 : over.deviceId) : null},
      ${staticCodeEnc}, ${over.instructions === undefined ? null : JSON.stringify(over.instructions)}::jsonb,
      ${over.role ?? 'primary'}, ${over.showFrom ?? 'after_check_in'}, ${over.sortOrder ?? 0})`)
  return id
}

export async function completeCheckIn(stayId: string, at: Date): Promise<void> {
  const checkIn = await getOrCreateCheckIn(db, stayId, { locale: 'en' })
  await markCheckInCompleted(db, checkIn.id, { completedBy: 'guest', at })
}

export async function releaseCheckIn(stayId: string, at: Date): Promise<void> {
  const checkIn = await getOrCreateCheckIn(db, stayId)
  await markCheckInReleased(db, checkIn.id, { at })
}

export function grantsOf(stayId: string): Promise<readonly Grant[]> {
  return loadGrantsForStay(db, cipher, stayId)
}

export async function onlyGrant(stayId: string): Promise<Grant> {
  const grants = await grantsOf(stayId)
  const grant = grants.at(0)
  if (grant === undefined || grants.length !== 1) {
    throw new Error(`expected one grant, found ${grants.length}`)
  }
  return grant
}

/** Marks a grant shown to the guest (protection starts) with plain SQL. */
export async function markShown(grantId: string, at: Date): Promise<void> {
  await db.execute(
    sql`update access_grant set first_shown_at = ${at.toISOString()} where id = ${grantId}`,
  )
}

export async function auditRows(): Promise<
  ReadonlyArray<{ readonly action: string; readonly details: unknown }>
> {
  const result = await db.execute(
    sql`select action, details from audit_log order by at, id`,
  )
  return result.rows.map((row) => ({
    action: String(row.action),
    details: row.details,
  }))
}

/** Everything written to stdout and stderr while `run` runs (still printed nowhere). */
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

/** A deterministic PIN source: cycles through digits so tests get stable, non-trivial PINs. */
export function sequenceRandom(digits: string): (max: number) => number {
  let at = 0
  return (max) => {
    const digit = Number(digits[at % digits.length])
    at += 1
    return digit % max
  }
}

/** Sets a grant's status with plain SQL (e.g. `failed`, which takes five resend rounds to reach otherwise). */
export async function setGrantStatus(
  grantId: string,
  status: Grant['status'],
): Promise<void> {
  await db.execute(
    sql`update access_grant set status = ${status} where id = ${grantId}`,
  )
}

/** A guest link row for the stay; `held` marks it kept with a protected code. */
export async function insertLink(
  stayId: string,
  over: { readonly held?: boolean } = {},
): Promise<string> {
  const id = newId()
  await db.execute(sql`
    insert into guest_link (id, stay_id, token_hash, expires_at, revoke_held)
    values (${id}, ${stayId}, ${id.replaceAll('-', '').padEnd(64, '0')}, '2027-01-14T00:00:00Z', ${over.held ?? false})`)
  return id
}

export async function linkRow(id: string): Promise<{
  readonly revokedAt: unknown
  readonly revokeHeld: unknown
}> {
  const result = await db.execute(
    sql`select revoked_at, revoke_held from guest_link where id = ${id}`,
  )
  const row = result.rows.at(0)
  return { revokedAt: row?.revoked_at ?? null, revokeHeld: row?.revoke_held }
}

/** Reconciler deps at `now` with the test settings and a fixed PIN source. */
export function reconcileDepsAt(
  provider: AccessProvider,
  now: Date,
  over: Partial<ReconcileAccessDeps> = {},
): ReconcileAccessDeps {
  return {
    db,
    cipher,
    provider,
    now: () => now,
    settings: SETTINGS,
    stayTimes: TIMES,
    prefix: PREFIX,
    random: sequenceRandom('4829157'),
    ...over,
  }
}

/** Two reconciler runs 5 minutes apart: the stay's codes are planned, sent and confirmed. */
export async function confirmCodes(
  provider: AccessProvider,
  from: Date = DAY_BEFORE,
): Promise<void> {
  await reconcileAccess(reconcileDepsAt(provider, from))
  await reconcileAccess(reconcileDepsAt(provider, minutesAfter(from, 5)))
}
