// A guest is a draft while being typed and becomes confirmed when "Save guest" is tapped with no errors (decision 92).
// Only the rule is modelled here; saving the draft itself (parseIdentity) needs no rules.
import type { CitizenshipGroup } from '#/shared/countries'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type { GUEST_STATUSES } from './code-lists'
import type { FieldError, FieldWarning, Identity } from './identity'
import { assessGuest } from './validate-guest'
import type { ValidationContext } from './validate-guest'

export type GuestStatus = (typeof GUEST_STATUSES)[number]

/** What the guest row keeps readable next to the encrypted identity (rules and counts need them). */
export interface ConfirmedGuest {
  readonly status: 'confirmed'
  readonly isMinor: boolean
  readonly citizenshipGroup: CitizenshipGroup
  readonly warnings: readonly FieldWarning[]
  /** The parsed identity to encrypt into `identity_enc`, so the caller does not parse the input again. */
  readonly identity: Identity
}

/** "Save guest": the guest is confirmed only if there are no errors; warnings are passed on but do not block. */
export function confirmGuest(
  input: unknown,
  context: ValidationContext,
): Result<ConfirmedGuest, readonly FieldError[]> {
  const { errors, warnings, citizenshipGroup, isMinor, identity } = assessGuest(
    input,
    context,
  )
  if (errors.length > 0 || citizenshipGroup === null || identity === null)
    return err(errors)
  return ok({
    status: 'confirmed',
    isMinor,
    citizenshipGroup,
    warnings,
    identity,
  })
}
