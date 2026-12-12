// The guest's name as the admin shows it outside the audited register: the first name and the last name's initial
// ("Ivan P."). Shared by the stay page, the ЕСТИ corrections and the batch rows, so the owner sees the same short name
// everywhere. Never logged.
import { listRegistrationGuests } from '#/modules/check-in/index.server'
import type { Identity } from '#/modules/check-in'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'

/** First name and initial; null when there is no identity (purged) or no name in it. */
export function maskedNameOf(
  identity: Pick<Identity, 'firstName' | 'lastName'> | null,
): string | null {
  if (identity === null) return null
  const first = identity.firstName?.trim() ?? ''
  const initial = identity.lastName?.trim().charAt(0) ?? ''
  const name = [first, initial === '' ? '' : `${initial}.`]
    .filter((part) => part !== '')
    .join(' ')
  return name === '' ? null : name
}

/** guest id → masked name, for the guests of these stays (one read per stay). */
export async function maskedGuestNames(
  db: AppDb,
  cipher: FieldCipher,
  stayIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> {
  const perStay = await Promise.all(
    [...new Set(stayIds)].map((stayId) =>
      listRegistrationGuests(db, cipher, stayId),
    ),
  )
  return new Map(
    perStay.flat().map((guest) => [guest.id, maskedNameOf(guest.identity)]),
  )
}
