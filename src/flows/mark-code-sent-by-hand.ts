// The owner's way out of `code_chat_failed` (decision 120): the chat send gave up on the stay's door code, the owner
// sent it by hand, and says so. Each grant the step gave up on is marked in its chat-attempt state, so the step stops
// trying it and the alert resolves on the next run; one `code_sent_by_hand` audit row per grant, in the same
// transaction. `chat_sent_at` is left alone: it means sent through the chat. The admin button comes with the stays
// screens. Reads no PIN.
import { listGrantIdsForStay } from '#/modules/access/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import {
  chatReadiness,
  readChatAttempts,
  saveChatAttempts,
} from './code-chat-attempts'
import type { ChatAttempts } from './code-chat-attempts'

export interface MarkCodeSentByHandInput {
  readonly stayId: string
  readonly now: Date
}

/** No grant of the stay was given up on by the chat step (nothing to mark; a stale or repeated click). */
export type MarkCodeSentByHandError = 'nothing_given_up'

export interface MarkedSentByHand {
  readonly grantIds: readonly string[]
}

async function givenUp(
  db: AppDb,
  stayId: string,
  now: Date,
): Promise<ReadonlyArray<{ grantId: string; attempts: ChatAttempts }>> {
  const result = []
  for (const grantId of await listGrantIdsForStay(db, stayId)) {
    const attempts = await readChatAttempts(db, grantId)
    if (attempts !== null && chatReadiness(attempts, now) === 'gave_up')
      result.push({ grantId, attempts })
  }
  return result
}

export async function markCodeSentByHand(
  db: AppDb,
  input: MarkCodeSentByHandInput,
): Promise<Result<MarkedSentByHand, MarkCodeSentByHandError>> {
  const { stayId, now } = input
  const marked = await db.transaction(async (tx) => {
    const grants = await givenUp(tx, stayId, now)
    for (const { grantId, attempts } of grants) {
      await saveChatAttempts(tx, grantId, {
        ...attempts,
        sentByHandAt: now.toISOString(),
      })
      await recordAudit(tx, {
        actor: 'owner',
        action: 'code_sent_by_hand',
        subjectType: 'stay',
        subjectId: stayId,
        details: { grantId },
      })
    }
    return grants.map((g) => g.grantId)
  })
  if (marked.length === 0) return err('nothing_given_up')
  logInfo('code_sent_by_hand', { stayId, grants: marked.length })
  return ok({ grantIds: marked })
}
