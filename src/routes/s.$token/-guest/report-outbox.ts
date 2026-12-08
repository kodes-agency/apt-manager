// The guest pages' side of the problem-report outbox (src/pwa/problem-outbox.ts): how an entry is sent with this
// page's token, and the sync every guest page runs (at load and on the `online` event), so a report saved without a
// connection goes out as soon as the phone is back. The report page listens for OUTBOX_CHANGED to refresh itself.
import { useEffect } from 'react'
import { flushOutbox, stayKeyOf } from '#/pwa/problem-outbox'
import type { SendEntry } from '#/pwa/problem-outbox'
import { problemOutbox } from '#/pwa/problem-outbox-idb'
import { sendProblemReportFn } from '#/server/guest/problems'
import type { SendReportAnswer } from '#/server/guest/problems'
import { markDropped } from './dropped-flag'
import { verdictOf } from './report-verdict'

/** Fired on window after a flush sent or dropped something: `detail` is the FlushResult. */
export const OUTBOX_CHANGED = 'problem-outbox-changed'

/** Sends one outbox entry with this page's token. Throws when the server cannot be reached. */
export function sendEntryWith(token: string): SendEntry<SendReportAnswer> {
  return async (entry) => {
    const answer = await sendProblemReportFn({
      data: {
        token,
        clientId: entry.clientId,
        category: entry.category,
        message: entry.message,
      },
    })
    return { verdict: verdictOf(answer), answer }
  }
}

async function syncOnce(token: string): Promise<void> {
  const result = await flushOutbox(
    problemOutbox(),
    await stayKeyOf(token),
    sendEntryWith(token),
  )
  // Remembered for the tab, so the notice shows on whichever guest page the guest is on (DroppedNotice).
  if (result.refused > 0) markDropped(window.sessionStorage)
  if (result.sent > 0 || result.refused > 0) {
    window.dispatchEvent(new CustomEvent(OUTBOX_CHANGED, { detail: result }))
  }
}

/** Sends this stay's waiting reports now and whenever the phone comes back online. */
export function useOutboxSync(token: string): void {
  useEffect(() => {
    const sync = () => {
      void syncOnce(token).catch(() => undefined)
    }
    sync()
    window.addEventListener('online', sync)
    return () => window.removeEventListener('online', sync)
  }, [token])
}

/** Mounted once in the guest layout: renders nothing. */
export function OutboxSync({ token }: { readonly token: string }) {
  useOutboxSync(token)
  return null
}
