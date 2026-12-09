// Shared set-up of the submit-check-in database tests (submit-check-in*.db.test.ts): the flow deps and the helpers that
// save a confirmed lead guest. Test support only; nothing in the app imports this file.
import { BG_LEAD, NOW, cipher, db } from './check-in-flows.test-support'
import { confirmCheckInGuest, saveGuestDraft } from './submit-check-in'
import type { SubmitCheckInDeps } from './submit-check-in'

export const deps: SubmitCheckInDeps = {
  db,
  cipher,
  now: () => NOW,
  currentHouseRulesVersion: 3,
}
export function valueOf<T, TError>(
  result: { ok: true; value: T } | { ok: false; error: TError },
): T {
  if (!result.ok)
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`)
  return result.value
}

export async function addLead(
  stayId: string,
  identity: object = BG_LEAD,
): Promise<string> {
  const saved = valueOf(
    await saveGuestDraft(
      { stayId, isLead: true, entryMethod: 'typed', identity },
      deps,
    ),
  )
  valueOf(
    await confirmCheckInGuest(
      { stayId, guestId: saved.guest.id, identity },
      deps,
    ),
  )
  return saved.guest.id
}
