// Issuing a guest link: a fresh token, only its hash is kept for lookup, plus the address and the expiry.
import { linkExpiresAt } from '#/modules/stays'
import { hashToken, newLinkToken } from '#/platform/crypto/tokens'
import { newId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { buildGuestUrl } from './guest-url'
import type { GuestOriginError } from './guest-url'
import type { GuestLinkRecord } from './types'

export interface IssueLinkInput {
  readonly stayId: string
  /** Check-out day, Sofia calendar day. */
  readonly departureOn: string
  /** Effective check-out (effectiveStayTimes); a late one past the grace day moves the expiry. */
  readonly checkOutAt: Date | null
  /** Setting `links.grace_days`. */
  readonly graceDays: number
  /** The guest host, e.g. https://stay.example.com (setting or environment). */
  readonly origin: string
}

/** The plain token and the full link. Secrets: store the url only encrypted (until it is written), never log either. */
export interface LinkSecret {
  readonly token: string
  readonly url: string
}

/**
 * A new link ready to insert. The secret is kept apart from the record (L1), so a record that is logged, audited or
 * spread into an insert can never carry the token by accident.
 */
export interface IssuedLink {
  readonly record: GuestLinkRecord
  readonly secret: LinkSecret
}

export type IssueLinkError = GuestOriginError | 'invalid_grace_days'

/** Same rule linkExpiresAt enforces; checked here so a bad setting is a result, not a throw. */
export function isValidGraceDays(days: number): boolean {
  return Number.isSafeInteger(days) && days >= 0
}

export function issueLink(
  input: IssueLinkInput,
): Result<IssuedLink, IssueLinkError> {
  if (!isValidGraceDays(input.graceDays)) return err('invalid_grace_days')
  const token = newLinkToken()
  const url = buildGuestUrl(input.origin, token)
  if (!url.ok) return url
  const record: GuestLinkRecord = {
    id: newId(),
    stayId: input.stayId,
    tokenHash: hashToken(token),
    expiresAt: linkExpiresAt(
      input.departureOn,
      input.graceDays,
      input.checkOutAt,
    ),
    revokedAt: null,
    revokeReason: null,
    revokeHeld: false,
    writtenAt: null,
    writeAttempts: 0,
    lastWriteError: null,
    firstOpenedAt: null,
    lastOpenedAt: null,
  }
  return ok({ record, secret: { token, url: url.value } })
}
