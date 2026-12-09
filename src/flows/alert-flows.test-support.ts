// Test support for the alert flow database tests (raise-alerts, run-alert-checks, deliver-alerts, acknowledge-alert):
// rows written with plain SQL, alert rows read back, and the deps every alert flow takes. Builds on the door-code
// test support (same throwaway database, cipher and stay inserts). Test support only; nothing in the app imports it.
import { sql } from 'drizzle-orm'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { buildAlert } from '#/modules/alerts'
import { findAlert, raiseAlert } from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import type { AlertSubject, StayRef } from '#/modules/alerts'
import {
  addGuest,
  getOrCreateCheckIn,
  updateGuest,
} from '#/modules/check-in/index.server'
import type { Identity } from '#/modules/check-in'
import { newId } from '#/shared/ids'
import { cipher, db } from './access-flows.test-support'
import { batchFor } from './check-in-flows.test-support'
import type { RaiseAlertsDeps } from './raise-alerts'

export const ADMIN_ORIGIN = 'https://admin.example.test'
/** A name that must never reach an alert or a log line. */
export const LEAD_NAME = 'Zlatomira Vasileva-Petkova'

export function raiseDeps(
  now: Date,
  over: Partial<RaiseAlertsDeps> = {},
): RaiseAlertsDeps {
  return {
    db,
    cipher,
    now: () => now,
    adminOrigin: ADMIN_ORIGIN,
    linkFailureUrgentHours: 72,
    ...over,
  }
}

export async function resetAlertTables(): Promise<void> {
  await resetDatabase(db)
}

/** Stores an encrypted lead name on the stay, the way the stays repo does. */
export async function setLeadName(stayId: string, name: string): Promise<void> {
  const enc = cipher.encrypt(
    { table: 'stay', column: 'lead_name_enc', rowId: stayId },
    name,
  )
  await db.execute(
    sql`update stay set lead_name_enc = ${enc} where id = ${stayId}`,
  )
}

export interface AlertRow {
  readonly id: string
  readonly kind: string
  readonly severity: string
  readonly repeats: number
  readonly dedupeKey: string
  readonly title: string
  readonly body: string
  readonly resolved: boolean
}

/** Every alert row, oldest first. */
export async function alertRows(): Promise<readonly AlertRow[]> {
  const result = await db.execute(
    sql`select id, kind, severity, repeats, dedupe_key, title, body, resolved_at from alert
      order by created_at, id`,
  )
  return result.rows.map((row) => ({
    id: String(row.id),
    kind: String(row.kind),
    severity: String(row.severity),
    repeats: Number(row.repeats),
    dedupeKey: String(row.dedupe_key),
    title: String(row.title),
    body: String(row.body),
    resolved: row.resolved_at !== null,
  }))
}

export const openRows = async (): Promise<readonly AlertRow[]> =>
  (await alertRows()).filter((r) => !r.resolved)

/** A stay reference for alerts that need no stay row (the alert table has no foreign key on the subject). */
export function fakeStayRef(): StayRef {
  return {
    id: newId(),
    beds24BookingId: 82_000_001,
    apartmentCode: 'A10',
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-12',
  }
}

/** Raises an alert directly through the module (for delivery and acknowledge tests). */
export async function raiseDirect(
  subject: AlertSubject,
  now: Date,
  adminOrigin: string = ADMIN_ORIGIN,
): Promise<Alert> {
  const built = buildAlert(subject, {
    now,
    adminOrigin,
    linkFailureUrgentHours: 72,
  })
  if (!built.ok) throw new Error(`test subject refused: ${built.error.reason}`)
  return (await raiseAlert(db, built.value, now)).alert
}

export async function alertById(id: string): Promise<Alert> {
  const found = await findAlert(db, id)
  if (found === null) throw new Error('alert not found')
  return found
}

export async function insertLink(
  stayId: string,
  over: {
    readonly writtenAt?: Date | null
    readonly firstOpenedAt?: Date | null
    readonly writeAttempts?: number
  } = {},
): Promise<string> {
  const id = newId()
  await db.execute(sql`
    insert into guest_link (id, stay_id, token_hash, expires_at, written_at, write_attempts, first_opened_at)
    values (${id}, ${stayId}, ${`hash-${id}`}, '2030-01-01T00:00:00Z',
      ${over.writtenAt?.toISOString() ?? null}, ${over.writeAttempts ?? 0},
      ${over.firstOpenedAt?.toISOString() ?? null})`)
  return id
}

export async function openLink(linkId: string, at: Date): Promise<void> {
  await db.execute(
    sql`update guest_link set first_opened_at = ${at.toISOString()} where id = ${linkId}`,
  )
}

export async function setGuestCounts(
  stayId: string,
  numAdult: number,
  numChild = 0,
): Promise<void> {
  await db.execute(
    sql`update stay set num_adult = ${numAdult}, num_child = ${numChild} where id = ${stayId}`,
  )
}

/** A made-up guest for the ЕСТИ reminder tests. */
const GUEST: Identity = {
  firstName: 'Иван',
  middleName: 'Петров',
  lastName: 'Тестов',
  birthDate: '1985-03-07',
  sex: 'M',
  citizenship: 'BG',
  egn: '8503070001',
  documentType: 'ICA',
  documentNumber: '987654321',
  documentCountry: 'BG',
  documentIssuedOn: '2020-05-01',
}

/** A confirmed guest of the stay, through the check-in repo (encrypted with the shared test cipher). */
export async function addConfirmedGuest(stayId: string): Promise<string> {
  const checkIn = await getOrCreateCheckIn(db, stayId, { locale: 'en' })
  const added = await addGuest(db, cipher, checkIn, {
    isLead: false,
    entryMethod: 'typed',
    identity: GUEST,
  })
  await updateGuest(
    db,
    cipher,
    { stayId, guestId: added.id },
    { status: 'confirmed' },
  )
  return added.id
}

/** A guest row whose identity cannot be decrypted: reading the stay's guests throws. */
export async function addUnreadableGuest(stayId: string): Promise<void> {
  const checkIn = await getOrCreateCheckIn(db, stayId, { locale: 'en' })
  await db.execute(sql`
    insert into guest (id, stay_id, check_in_id, position, entry_method, status, identity_enc)
    values (${newId()}, ${stayId}, ${checkIn.id}, 99, 'typed', 'confirmed', 'not-a-ciphertext')`)
}

/** A registration row of the guest in one status (seeded apartment A10). */
export async function insertRegistration(
  stayId: string,
  guestId: string,
  status: 'pending' | 'exported' | 'submitted' | 'done_in_portal' | 'void',
): Promise<void> {
  const batchId = await batchFor(status)
  await db.execute(sql`
    insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status, batch_id, row_hash)
    values (${newId()}, ${stayId}, ${guestId}, '019b0000-0000-7000-8000-000000000a10', '123456', ${newId()}, 'NEW',
      ${status}, ${batchId}, ${'h'.repeat(64)})`)
}

/** Overwrites a stored state value with something of the wrong shape. */
export async function writeRawState(
  key: string,
  value: unknown,
): Promise<void> {
  await db.execute(sql`
    insert into integration_state (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}
