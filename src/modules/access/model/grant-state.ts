// The access grant state machine (data-model "Access grant"): one pure handler per event. Each returns a new grant
// or an error Result; nothing throws and nothing is changed in place. Arrows added to the drawn machine: two so a
// late-appearing code is adopted instead of duplicated (planned/failed --seen--> confirmed), and one so a code whose
// createKey answered after its grant was cancelled is still deleted (cancelled --create_landed--> revoking).
// The reconciler applies `create_sent` BEFORE it calls createKey (record before sending): a create that times out
// may still land, so the grant must already count as sent. A refusal that says the hub, the keypad or the quota is
// down, or SwitchBot cannot be reached (ATTEMPT_FREE_REFUSALS), gives that attempt back with `create_refused` (C1,
// L3-05): an outage has its own alerts, and the grant keeps trying every 10 minutes instead of becoming `failed`.
// Other failures keep counting toward the cap.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type { ProviderErrorKind } from '../provider'
import { ACCESS_GRANT_LIVE_STATUSES } from './code-lists'
import { isProtected } from './timing'
import { OWNER_REVOKE_REASONS } from './types'
import type {
  AccessSettings,
  GrantState,
  GrantStatus,
  GrantRevokeReason,
} from './types'

/** Assumption (architecture 7.3): createKey attempts before a grant becomes `failed`. */
export const MAX_CREATE_ATTEMPTS = 5

/**
 * Refusals of a createKey that say the environment is down, not the code (owner question 36): the hub, keypad or
 * quota has its own alert or log, or SwitchBot could not be reached at all (`network`, a timeout or a dropped
 * connection). They never count toward the cap, so a vendor incident cannot fail a grant. A `network` failure may
 * still have reached the keypad, which is why the grant stays `creating` with its send time: the resend wait keeps a
 * second create away, a duplicate is deleted by name, and a retire deletes the code. `unknown` still counts: it also
 * covers a code SwitchBot really rejects, which must end in `failed` and its alert.
 */
export const ATTEMPT_FREE_REFUSALS: ReadonlySet<ProviderErrorKind> = new Set([
  'hub_offline',
  'device_offline',
  'unauthorized',
  'rate_limited',
  'network',
])

export type GrantEvent =
  | { readonly type: 'create_sent'; readonly at: Date; readonly startsAt: Date }
  /** A createKey came back OK for a grant that was retired meanwhile: the code may land, so it must be deleted. */
  | { readonly type: 'create_landed'; readonly at: Date }
  | { readonly type: 'call_failed'; readonly at: Date; readonly error: string }
  /** A createKey refused with one of ATTEMPT_FREE_REFUSALS: the attempt `create_sent` counted is given back. */
  | {
      readonly type: 'create_refused'
      readonly at: Date
      readonly error: ProviderErrorKind
    }
  | { readonly type: 'seen'; readonly at: Date; readonly providerKeyId: string }
  | { readonly type: 'missing'; readonly at: Date }
  | { readonly type: 'gave_up'; readonly at: Date }
  | { readonly type: 'ended'; readonly at: Date }
  | {
      readonly type: 'not_needed'
      readonly at: Date
      readonly reason: GrantRevokeReason
    }
  | {
      readonly type: 'revoke'
      readonly at: Date
      readonly reason: GrantRevokeReason
    }
  | {
      readonly type: 'hold'
      readonly at: Date
      readonly reason: GrantRevokeReason
    }
  | { readonly type: 'unhold'; readonly at: Date }
  | { readonly type: 'revoke_now'; readonly at: Date }
  | { readonly type: 'delete_sent'; readonly at: Date }
  | { readonly type: 'gone'; readonly at: Date }
  | { readonly type: 'delete_unverified'; readonly at: Date }
  | { readonly type: 'retry'; readonly at: Date }

export type GrantEventType = GrantEvent['type']

export type TransitionError =
  | {
      readonly kind: 'illegal_transition'
      readonly from: GrantStatus
      readonly event: GrantEventType
      readonly held: boolean
    }
  | { readonly kind: 'protected' }
  | { readonly kind: 'not_protected' }
  | { readonly kind: 'attempts_left' }
  | { readonly kind: 'attempts_exhausted' }
  | { readonly kind: 'before_end' }
  | { readonly kind: 'sent_before' }
  | { readonly kind: 'never_sent' }
  | { readonly kind: 'counts_as_attempt' }

export type GrantRules = Pick<AccessSettings, 'protectHours' | 'deleteAttempts'>

type Outcome<TGrant> = Result<TGrant, TransitionError>
type Handler = <TGrant extends GrantState>(
  grant: TGrant,
  event: GrantEvent,
  rules: GrantRules,
) => Outcome<TGrant> | null

const LIVE: readonly GrantStatus[] = ACCESS_GRANT_LIVE_STATUSES

/**
 * Whether createKey may have reached the keypad: anything past planned, or a planned grant retried by the owner
 * (retry keeps `lastAttemptAt`, the time of the last send, for exactly this).
 */
export function wasSent(grant: GrantState): boolean {
  return (
    grant.status !== 'planned' ||
    grant.attempts > 0 ||
    grant.lastAttemptAt !== null
  )
}

function is(
  grant: GrantState,
  statuses: readonly GrantStatus[],
  held = false,
): boolean {
  return statuses.includes(grant.status) && grant.revokeHeld === held
}

// Each handler returns null when the event does not apply to the grant's status (an illegal transition).
const handlers: { readonly [K in GrantEventType]: Handler } = {
  create_sent: (g, e) => {
    if (
      e.type !== 'create_sent' ||
      !is(g, ['planned', 'creating'], g.revokeHeld)
    )
      return null
    if (g.attempts >= MAX_CREATE_ATTEMPTS)
      return err({ kind: 'attempts_exhausted' })
    return ok({
      ...g,
      status: 'creating',
      attempts: g.attempts + 1,
      lastAttemptAt: e.at,
      startsAt: e.startsAt,
    })
  },
  create_landed: (g, e) => {
    if (g.status === 'revoking') return ok({ ...g, lastAttemptAt: e.at })
    if (g.status !== 'cancelled') return null
    return ok({
      ...g,
      status: 'revoking',
      deleteAttempts: 0,
      lastAttemptAt: e.at,
    })
  },
  // Keeps `lastAttemptAt`, so the next try still waits the resend time.
  create_refused: (g, e) => {
    if (
      e.type !== 'create_refused' ||
      g.status !== 'creating' ||
      g.attempts === 0
    )
      return null
    if (!ATTEMPT_FREE_REFUSALS.has(e.error))
      return err({ kind: 'counts_as_attempt' })
    return ok({ ...g, attempts: g.attempts - 1, lastError: e.error })
  },
  call_failed: (g, e) => {
    if (
      e.type !== 'call_failed' ||
      !['planned', 'creating', 'revoking'].includes(g.status)
    )
      return null
    return ok({ ...g, lastError: e.error })
  },
  seen: (g, e) => {
    if (
      e.type !== 'seen' ||
      !['planned', 'creating', 'failed'].includes(g.status)
    )
      return null
    return ok({
      ...g,
      status: 'confirmed',
      confirmedAt: e.at,
      providerKeyId: e.providerKeyId,
      lastError: null,
    })
  },
  missing: (g) => {
    if (g.status !== 'confirmed') return null
    return ok({ ...g, status: 'creating', attempts: 0, lastAttemptAt: null })
  },
  gave_up: (g) => {
    if (g.status !== 'creating') return null
    if (g.attempts < MAX_CREATE_ATTEMPTS) return err({ kind: 'attempts_left' })
    return ok({ ...g, status: 'failed' })
  },
  ended: (g, e) => {
    if (!LIVE.includes(g.status)) return null
    if (e.at.getTime() < g.endsAt.getTime()) return err({ kind: 'before_end' })
    return ok({ ...g, status: 'expired' })
  },
  not_needed: (g, e) => {
    if (e.type !== 'not_needed' || !is(g, ['planned'])) return null
    if (wasSent(g)) return err({ kind: 'sent_before' })
    return ok({ ...g, status: 'cancelled', revokeReason: e.reason })
  },
  revoke: (g, e, rules) => {
    if (e.type !== 'revoke' || !is(g, LIVE)) return null
    if (!wasSent(g)) return err({ kind: 'never_sent' })
    const ownerAction = OWNER_REVOKE_REASONS.includes(e.reason)
    if (!ownerAction && isProtected(g, e.at, rules.protectHours))
      return err({ kind: 'protected' })
    return ok({
      ...g,
      status: 'revoking',
      revokeReason: e.reason,
      deleteAttempts: 0,
    })
  },
  hold: (g, e, rules) => {
    if (e.type !== 'hold' || !is(g, LIVE) || !wasSent(g)) return null
    if (!isProtected(g, e.at, rules.protectHours))
      return err({ kind: 'not_protected' })
    return ok({ ...g, revokeHeld: true, revokeReason: e.reason })
  },
  unhold: (g) => {
    if (!is(g, LIVE, true)) return null
    return ok({ ...g, revokeHeld: false, revokeReason: null })
  },
  // Always 'owner', also over a hold's reason: the diff then never plans this code again (decision 118). The flow's
  // audit row keeps the hold reason, read before this transition.
  revoke_now: (g) => {
    if (!LIVE.includes(g.status)) return null
    if (!wasSent(g))
      return ok({
        ...g,
        status: 'cancelled',
        revokeHeld: false,
        revokeReason: 'owner',
      })
    return ok({
      ...g,
      status: 'revoking',
      revokeHeld: false,
      revokeReason: 'owner',
      deleteAttempts: 0,
    })
  },
  delete_sent: (g, e, rules) => {
    if (g.status !== 'revoking') return null
    if (g.deleteAttempts >= rules.deleteAttempts)
      return err({ kind: 'attempts_exhausted' })
    return ok({
      ...g,
      deleteAttempts: g.deleteAttempts + 1,
      lastAttemptAt: e.at,
    })
  },
  gone: (g, e) => {
    if (!['revoking', 'revoke_unverified'].includes(g.status)) return null
    return ok({ ...g, status: 'revoked', revokedAt: e.at })
  },
  delete_unverified: (g, _e, rules) => {
    if (g.status !== 'revoking') return null
    if (g.deleteAttempts < rules.deleteAttempts)
      return err({ kind: 'attempts_left' })
    return ok({ ...g, status: 'revoke_unverified' })
  },
  retry: (g) => {
    if (g.status !== 'failed') return null
    return ok({
      ...g,
      status: 'planned',
      attempts: 0,
      lastError: null,
    })
  },
}

/** The grant after `event`, or why the event is not allowed now. */
export function applyGrantEvent<TGrant extends GrantState>(
  grant: TGrant,
  event: GrantEvent,
  rules: GrantRules,
): Outcome<TGrant> {
  const outcome = handlers[event.type](grant, event, rules)
  if (outcome) return outcome
  return err({
    kind: 'illegal_transition',
    from: grant.status,
    event: event.type,
    held: grant.revokeHeld,
  })
}
