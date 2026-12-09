// The chat send's attempts per grant (A6), kept in `integration_state` under `access.chat.<grantId>` (no migration):
// definite refusals and "maybe sent" outcomes (a timeout or an unreadable reply may have delivered the message).
// After MAX_CHAT_REFUSALS refusals or MAX_CHAT_MAYBE_SENT maybe-sent tries the step gives up on the grant and the
// owner is alerted (`code_chat_failed`: send it by hand); after a maybe-sent try it waits CHAT_MAYBE_SENT_WAIT_MINUTES
// so a delivered message is not repeated every 5 minutes. Beds24's credit limit (`rate_limited`) also waits, like a
// maybe-sent try, so a busy credit window does not use up the refusals in 15 minutes. Once the owner says the code
// went out by hand (`sentByHandAt`), the step stops trying and the alert resolves. Rows go once the code is sent or
// no longer waiting.
import { z } from 'zod'
import type { GuestMessengerErrorKind } from '#/modules/access'
import type { AppDb } from '#/platform/db/client'
import {
  deleteStateValue,
  deleteStateValuesExcept,
  readStateValue,
  writeStateValue,
} from '#/platform/state/integration-state'
import type { StateKey, StateKeyPrefix } from '#/platform/state/keys'

export const CHAT_STATE_PREFIX = 'access.chat.' satisfies StateKeyPrefix
/** Definite refusals before the step gives up on a grant. */
export const MAX_CHAT_REFUSALS = 3
/** Tries whose outcome is unknown before the step gives up on a grant. */
export const MAX_CHAT_MAYBE_SENT = 3
/** Wait after a try whose outcome is unknown. */
export const CHAT_MAYBE_SENT_WAIT_MINUTES = 30

const MS_PER_MINUTE = 60_000

/**
 * Counted as "maybe sent" (wait, then try again): the send may have reached the guest (a timeout, an unreadable
 * reply, an error the adapter cannot place), or Beds24 asked to wait (`rate_limited`, owner question 35).
 */
const MAYBE_SENT: ReadonlySet<GuestMessengerErrorKind> = new Set([
  'network',
  'unknown',
  'invalid_response',
  'rate_limited',
])

const attemptsSchema = z.object({
  refusals: z.number().int().min(0),
  maybeSent: z.number().int().min(0),
  lastTryAt: z.iso.datetime(),
  /** The owner sent the code by hand after the step gave up (`markCodeSentByHand`). */
  sentByHandAt: z.iso.datetime().optional(),
})

export type ChatAttempts = z.infer<typeof attemptsSchema>

export type ChatReadiness = 'ready' | 'waiting' | 'gave_up' | 'sent_by_hand'

const keyOf = (grantId: string): StateKey => `${CHAT_STATE_PREFIX}${grantId}`

export function readChatAttempts(
  db: AppDb,
  grantId: string,
): Promise<ChatAttempts | null> {
  return readStateValue(db, keyOf(grantId), attemptsSchema)
}

/** Whether a grant may be sent now, must wait after a maybe-sent try, was given up on, or was sent by hand. */
export function chatReadiness(
  attempts: ChatAttempts | null,
  now: Date,
): ChatReadiness {
  if (attempts === null) return 'ready'
  if (attempts.sentByHandAt !== undefined) return 'sent_by_hand'
  if (
    attempts.refusals >= MAX_CHAT_REFUSALS ||
    attempts.maybeSent >= MAX_CHAT_MAYBE_SENT
  )
    return 'gave_up'
  if (attempts.maybeSent === 0) return 'ready'
  const waited =
    (now.getTime() - new Date(attempts.lastTryAt).getTime()) / MS_PER_MINUTE
  return waited >= CHAT_MAYBE_SENT_WAIT_MINUTES ? 'ready' : 'waiting'
}

/** The attempts after one failed send. */
export function afterFailure(
  attempts: ChatAttempts | null,
  kind: GuestMessengerErrorKind,
  now: Date,
): ChatAttempts {
  const base = attempts ?? { refusals: 0, maybeSent: 0, lastTryAt: '' }
  const maybe = MAYBE_SENT.has(kind)
  return {
    refusals: base.refusals + (maybe ? 0 : 1),
    maybeSent: base.maybeSent + (maybe ? 1 : 0),
    lastTryAt: now.toISOString(),
  }
}

export async function saveChatAttempts(
  db: AppDb,
  grantId: string,
  attempts: ChatAttempts,
): Promise<void> {
  const { sentByHandAt, ...counts } = attempts
  await writeStateValue(
    db,
    keyOf(grantId),
    sentByHandAt === undefined ? counts : { ...counts, sentByHandAt },
  )
}

export async function forgetChatAttempts(
  db: AppDb,
  grantIds: readonly string[],
): Promise<void> {
  for (const grantId of grantIds) await deleteStateValue(db, keyOf(grantId))
}

/** Drops the attempts of every grant that no longer waits for the chat (sent, ended, retired, not wanted). */
export function keepChatAttemptsOnly(
  db: AppDb,
  waitingGrantIds: readonly string[],
): Promise<number> {
  return deleteStateValuesExcept(
    db,
    CHAT_STATE_PREFIX,
    waitingGrantIds.map(keyOf),
  )
}
