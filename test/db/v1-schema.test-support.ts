// Shared set-up of the v1 schema database tests (v1-schema*.db.test.ts): the connection, the Postgres error codes and one
// valid row per table. Test support only; nothing in the app imports this file.
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'vitest'
import { accessGrant, accessPoint } from '#/modules/access/schema'
import { alert } from '#/modules/alerts/schema'
import { checkIn, guest } from '#/modules/check-in/schema'
import { guestLink } from '#/modules/guest-links/schema'
import { guide, guideBlock } from '#/modules/guides/schema'
import { media } from '#/modules/media/schema'
import { problemReport } from '#/modules/problems/schema'
import { registration, registrationBatch } from '#/modules/registration/schema'
import { beds24Event } from '#/modules/stays/schema'
import { insertStay } from '../support/insert-stay'

export const db = drizzle(inject('databaseUrl'))
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'

export const CHECK_VIOLATION = '23514'
export const UNIQUE_VIOLATION = '23505'
export const FOREIGN_KEY_VIOLATION = '23503'
export const RESTRICT_VIOLATION = '23001'
/**
 * A delete refused by an ON DELETE RESTRICT foreign key: Postgres 18 (CI, Railway) reports restrict_violation,
 * Postgres 17 and earlier foreign_key_violation.
 */
export const RESTRICT_REFUSALS = [FOREIGN_KEY_VIOLATION, RESTRICT_VIOLATION]
// The Postgres error code of a failed statement, or null when it did not fail.
export async function pgCode(run: Promise<unknown>): Promise<string | null> {
  try {
    await run
    return null
  } catch (error) {
    let current: unknown = error
    while (current instanceof Error) {
      const code = (current as { code?: unknown }).code
      if (typeof code === 'string') return code
      current = current.cause
    }
    throw error
  }
}

export async function makeStay(): Promise<string> {
  return (await insertStay(db)).id
}

export async function makeAccessPoint(): Promise<string> {
  const id = randomUUID()
  await db.insert(accessPoint).values({
    id,
    apartmentId: A10_ID,
    name: 'A10 door',
    kind: 'apartment_door',
    method: 'provider_code',
    provider: 'switchbot',
  })
  return id
}

export function grantValues(
  stayId: string,
  accessPointId: string,
  status = 'planned',
) {
  return {
    id: randomUUID(),
    stayId,
    accessPointId,
    apartmentId: A10_ID,
    providerKeyName: `key-${randomUUID()}`,
    startsAt: new Date('2027-01-08T12:00:00Z'),
    endsAt: new Date('2027-01-12T10:00:00Z'),
    status,
  }
}

export function linkValues(stayId: string) {
  return {
    id: randomUUID(),
    stayId,
    tokenHash: randomUUID(),
    expiresAt: new Date('2027-01-14T21:59:00Z'),
  }
}

// One valid row per table, so a test can break exactly one column.
export async function seedOneOfEach() {
  const stayId = await makeStay()
  const accessPointId = await makeAccessPoint()
  const checkInId = randomUUID()
  const guestId = randomUUID()
  const batchId = randomUUID()
  const guideId = randomUUID()
  await db.insert(guestLink).values(linkValues(stayId))
  await db.insert(checkIn).values({ id: checkInId, stayId })
  await db.insert(guest).values({
    id: guestId,
    stayId,
    checkInId,
    position: 1,
    isLead: true,
    entryMethod: 'typed',
  })
  await db.insert(registrationBatch).values({
    id: batchId,
    apartmentId: A10_ID,
    placeUin: 'x',
    rowCount: 1,
  })
  await db.insert(registration).values({
    id: randomUUID(),
    stayId,
    guestId,
    apartmentId: A10_ID,
    placeUin: 'x',
    registerUin: 'y',
    action: 'NEW',
  })
  await db.insert(accessGrant).values(grantValues(stayId, accessPointId))
  await db.insert(guide).values({
    id: guideId,
    slug: 'wifi',
    title: { en: 'Wi-Fi', bg: 'Wi-Fi' },
    category: 'apartment',
  })
  await db.insert(guideBlock).values({
    id: randomUUID(),
    guideId,
    type: 'text',
    content: {},
  })
  await db.insert(media).values({
    id: randomUUID(),
    objectKey: randomUUID(),
    kind: 'image',
    purpose: 'guide',
    contentType: 'image/jpeg',
    bytes: 10,
  })
  await db.insert(problemReport).values({
    id: randomUUID(),
    stayId,
    clientId: randomUUID(),
    category: 'other',
  })
  await db.insert(alert).values({
    id: randomUUID(),
    kind: 'code_unconfirmed',
    severity: 'urgent',
    dedupeKey: 'k',
    title: 't',
    body: 'b',
  })
  await db.insert(beds24Event).values({
    id: randomUUID(),
    bookingId: 1,
    modifiedAt: new Date(),
    source: 'webhook',
    outcome: 'applied',
  })
}

// [table, column, a value the CHECK must refuse]
export const BAD_VALUES: [string, string, string | number][] = [
  ['stay', 'status', 'booked'],
  ['stay', 'channel', 'expedia'],
  ['guest_link', 'revoke_reason', 'expired'],
  ['beds24_event', 'source', 'email'],
  ['beds24_event', 'outcome', 'failed'],
  ['check_in', 'status', 'done'],
  ['check_in', 'completed_by', 'system'],
  ['guest', 'citizenship_group', 'eu'],
  ['guest', 'entry_method', 'photo'],
  ['guest', 'status', 'submitted'],
  ['registration', 'action', 'NEWS'],
  ['registration', 'status', 'done'],
  ['registration_batch', 'channel', 'email'],
  ['access_point', 'kind', 'window'],
  ['access_point', 'method', 'magic'],
  ['access_point', 'provider', 'nuki'],
  ['access_point', 'role', 'backup'],
  ['access_point', 'show_from', 'never'],
  ['access_grant', 'status', 'live'],
  ['access_grant', 'revoke_reason', 'bored'],
  ['guide', 'category', 'pool'],
  ['guide', 'visibility', 'never'],
  ['guide', 'status', 'archived'],
  ['guide_block', 'type', 'video_wall'],
  ['media', 'kind', 'audio'],
  ['media', 'purpose', 'avatar'],
  ['problem_report', 'status', 'closed'],
  ['alert', 'severity', 'critical'],
  ['alert', 'kind', 'made_up'],
  ['alert', 'subject_type', 'user'],
  ['problem_report', 'category', 'noise'],
  ['registration', 'void_reason', 'because'],
  ['stay', 'beds24_status', 'booked'],
  ['stay', 'no_show_by', 'guest'],
  ['check_in', 'locale', 'de'],
  ['alert', 'repeats', 3],
  ['alert', 'repeats', -1],
]
