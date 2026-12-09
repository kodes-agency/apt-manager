// Shared set-up of the access repo database tests (repo*.db.test.ts): the connection, the ciphers, and helpers that write
// stays, access points and grants. Test support only; nothing in the app imports this file.
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import type { GrantRules } from './model/grant-state'
import type { Grant } from './model/types'
import { loadReconcilerGrants } from './repo'
import { accessGrant, accessPoint } from './schema'
import { insertStay } from '../../../test/support/insert-stay'

export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})
export const otherCipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 9) },
})
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const A11_ID = '019b0000-0000-7000-8000-000000000a11'
export const RULES: GrantRules = { protectHours: 48, deleteAttempts: 3 }
export const NOW = new Date('2027-01-10T12:00:00Z')
export const START = new Date('2027-01-10T13:00:00Z')
export const END = new Date('2027-01-12T09:00:00Z')
export const PIN = '482915'

export async function makeStay(): Promise<string> {
  return (await insertStay(db, { apartmentId: A10_ID })).id
}

export async function makePoint(
  over: Partial<typeof accessPoint.$inferInsert> = {},
): Promise<string> {
  const id = over.id ?? newId()
  await db.insert(accessPoint).values({
    id,
    apartmentId: A10_ID,
    name: 'A10 door',
    kind: 'apartment_door',
    method: 'provider_code',
    provider: 'switchbot',
    providerDeviceId: 'dev-a10',
    ...over,
  })
  return id
}

export interface SeedOver {
  readonly status?: Grant['status']
  readonly revokeHeld?: boolean
  readonly keyName?: string
  readonly endsAt?: Date
  readonly firstShownAt?: Date | null
  readonly pin?: string
  readonly attempts?: number
}

export async function seedGrant(
  stayId: string,
  pointId: string,
  over: SeedOver = {},
): Promise<string> {
  const id = newId()
  const endsAt = over.endsAt ?? END
  // A grant that ended before the usual window starts gets an earlier window: ends_at must be after starts_at.
  const startsAt =
    endsAt > START ? START : new Date(endsAt.getTime() - 3_600_000)
  await db.insert(accessGrant).values({
    id,
    stayId,
    accessPointId: pointId,
    apartmentId: A10_ID,
    providerKeyName: over.keyName ?? `aptm-t-${id.slice(-8)}-1`,
    pinEnc: cipher.encrypt(
      { table: 'access_grant', column: 'pin_enc', rowId: id },
      JSON.stringify(over.pin ?? PIN),
    ),
    startsAt,
    endsAt,
    status: over.status ?? 'confirmed',
    revokeHeld: over.revokeHeld ?? false,
    firstShownAt: over.firstShownAt ?? null,
    attempts: over.attempts ?? 1,
    lastAttemptAt: NOW,
  })
  return id
}

export async function grantOf(id: string): Promise<Grant> {
  const grants = await loadReconcilerGrants(db, cipher, { now: NOW })
  const grant = grants.find((g) => g.id === id)
  if (!grant) throw new Error('grant not loaded')
  return grant
}

export function newGrant(stayId: string, pointId: string, keyName: string) {
  return {
    id: newId(),
    stayId,
    accessPointId: pointId,
    apartmentId: A10_ID,
    deviceId: 'dev-a10',
    replacesGrantId: null,
    providerKeyName: keyName,
    pin: PIN,
    startsAt: START,
    endsAt: END,
  }
}

export async function emptyTables() {
  await resetDatabase(db)
}
