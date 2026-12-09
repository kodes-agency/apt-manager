// What the door-code flows share: the stay as the access rules see it (effective times, check-in status, short id),
// the stays the reconciler must look at, and the apartment code for audit rows. Reads only; no network.
import type { AccessSettings, AccessStay, GrantRules } from '#/modules/access'
import { getCheckIn } from '#/modules/check-in/index.server'
import type { CheckInStatus } from '#/modules/check-in'
import { effectiveStayTimes } from '#/modules/stays'
import {
  getStayRecord,
  listApartments,
  listStaysInWindow,
} from '#/modules/stays/index.server'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'

/** Stays that departed up to this many days ago still load (their recent grants may need a last look). */
export const RECONCILE_PAST_DAYS = 7
/** How far ahead the reconciler looks: Beds24 takes bookings about 500 days ahead. */
export const RECONCILE_AHEAD_DAYS = 550

export const grantRules = (settings: AccessSettings): GrantRules => ({
  protectHours: settings.protectHours,
  deleteAttempts: settings.deleteAttempts,
})

export function toAccessStay(
  record: StayRecord,
  checkInStatus: CheckInStatus,
  times: StayTimeSettings,
): AccessStay {
  const effective = effectiveStayTimes(record, times)
  return {
    id: record.id,
    shortId: record.shortId,
    status: record.status,
    apartmentId: record.apartmentId,
    arrivalOn: record.arrivalOn,
    departureOn: record.departureOn,
    checkInAt: effective.checkInAt,
    checkOutAt: effective.checkOutAt,
    noShowAt: record.noShowAt,
    checkInStatus,
    fallbackShownAt: record.fallbackShownAt,
  }
}

async function checkInStatusOf(
  db: AppDb,
  stayId: string,
): Promise<CheckInStatus> {
  return (await getCheckIn(db, stayId))?.status ?? 'not_started'
}

export interface LoadedStay {
  readonly record: StayRecord
  readonly stay: AccessStay
  /** When the guest completed check-in; null when not (yet), or released by the owner. */
  readonly checkInCompletedAt: Date | null
}

export async function loadAccessStay(
  db: AppDb,
  cipher: FieldCipher,
  stayId: string,
  times: StayTimeSettings,
): Promise<LoadedStay | null> {
  // The access diff never shows a name, so it is not decrypted.
  const record = await getStayRecord(db, cipher, stayId, {
    decryptName: false,
  })
  if (record === null) return null
  const checkIn = await getCheckIn(db, stayId)
  return {
    record,
    stay: toAccessStay(record, checkIn?.status ?? 'not_started', times),
    checkInCompletedAt: checkIn?.completedAt ?? null,
  }
}

/**
 * Every stay present from RECONCILE_PAST_DAYS ago to RECONCILE_AHEAD_DAYS ahead (so every booked stay whose window
 * could overlap a held or unverified code is in the diff), plus the stays of `alsoStayIds` outside that window.
 * One check-in read per stay: fine for two apartments (a batch read would be a check-in repo addition).
 */
export async function loadStaysForReconcile(
  db: AppDb,
  cipher: FieldCipher,
  now: Date,
  times: StayTimeSettings,
  alsoStayIds: readonly string[] = [],
): Promise<readonly AccessStay[]> {
  const today = sofiaDateOf(now)
  const listed = await listStaysInWindow(
    db,
    cipher,
    {
      fromDay: addDays(today, -RECONCILE_PAST_DAYS),
      toDay: addDays(today, RECONCILE_AHEAD_DAYS),
    },
    { decryptName: false },
  )
  if (!listed.ok) throw new Error('Reconcile stay window is invalid')
  const known = new Set(listed.value.map((s) => s.id))
  const missing = [...new Set(alsoStayIds)].filter((id) => !known.has(id))
  const extra = await Promise.all(
    missing.map((id) => getStayRecord(db, cipher, id, { decryptName: false })),
  )
  const records = [
    ...listed.value,
    ...extra.flatMap((r) => (r === null ? [] : [r])),
  ]
  return Promise.all(
    records.map(async (r) =>
      toAccessStay(r, await checkInStatusOf(db, r.id), times),
    ),
  )
}

/** The apartment's code (A10) for audit details and alert subjects, or undefined when unknown. */
export async function apartmentCodeOf(
  db: AppDb,
  apartmentId: string | null,
): Promise<string | undefined> {
  if (apartmentId === null) return undefined
  const apartments = await listApartments(db)
  return apartments.find((row) => row.id === apartmentId)?.code
}
