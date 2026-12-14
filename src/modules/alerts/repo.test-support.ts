// Shared set-up of the alerts repo database tests (repo*.db.test.ts): the connection, the context and the draft builders.
// Test support only; nothing in the app imports this file.
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'vitest'
import { newId } from '#/shared/ids'
import { alert } from './schema'
import { buildAlert } from './model/build-alert'
import type { AlertContext, AlertDraft } from './model/build-alert'
import type { AlertSubject, StayRef } from './model/alert-subject'
import { raiseAlert } from './repo'

export const db = drizzle(inject('databaseUrl'))

export const ADMIN_ORIGIN = 'https://app.example.test'
export const CONTEXT: AlertContext = Object.freeze({
  adminOrigin: ADMIN_ORIGIN,
  now: new Date('2026-12-10T08:00:00Z'),
  linkFailureUrgentHours: 72,
})
export const T0 = new Date('2026-12-10T08:00:00.000Z')
export const minutesAfter = (start: Date, minutes: number): Date =>
  new Date(start.getTime() + minutes * 60_000)

export function stayRef(): StayRef {
  return {
    id: newId(),
    beds24BookingId: 81_000_001,
    apartmentCode: 'A10',
    arrivalOn: '2026-12-20',
    departureOn: '2026-12-23',
  }
}

export function draftFor(subject: AlertSubject): AlertDraft {
  const built = buildAlert(subject, CONTEXT)
  if (!built.ok) throw new Error(`test subject refused: ${built.error.reason}`)
  return built.value
}

export const unconfirmed = (stay: StayRef = stayRef()): AlertDraft =>
  draftFor({ kind: 'code_unconfirmed', stay })
export const revokeUnverified = (
  stay: StayRef,
  overlaps: boolean,
): AlertDraft =>
  draftFor({ kind: 'revoke_unverified', stay, overlapsAnotherStay: overlaps })
export const heldCode = (stay: StayRef, overlaps: boolean): AlertDraft =>
  draftFor({ kind: 'held_code', stay, overlapsAnotherStay: overlaps })
export const batteryLow = (code = 'A10'): AlertDraft =>
  draftFor({ kind: 'battery_low', apartmentCode: code, device: 'lock' })

export const NETWORK_ERROR = { kind: 'network', detail: 'timed out' } as const
export async function raised(draft: AlertDraft, now: Date = T0) {
  const outcome = await raiseAlert(db, draft, now)
  return outcome.alert
}

export async function allRows() {
  return db.select().from(alert)
}
