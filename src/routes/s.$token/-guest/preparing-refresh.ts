// While a checked-in guest's door code is "being prepared", the access page checks again every 30 seconds while it is
// on the screen (GR-2), so the code, or the lockbox once the short wait after check-in is over, shows without a
// reload. It asks the server for the view and reloads the page's data only when what shows has changed; a failed
// check (no connection) keeps the page as it is. It stops after 10 minutes: by then the 5-minute job has run twice.
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import type { GuestAccessItem } from '#/flows/load-guest-access'
import type { FallbackReason } from '#/modules/access'
import { getGuestAccess } from '#/server/guest/access'

const RECHECK_MS = 30_000
const MAX_CHECKS = 20

/** A checked-in guest sees a door whose code is still being prepared. */
export function waitsForCode(view: {
  readonly isCheckedIn: boolean
  readonly items: readonly GuestAccessItem[]
}): boolean {
  return view.isCheckedIn && view.items.some((i) => i.code.kind === 'preparing')
}

/** What shows, without any code: which kind of code each item has, and the fallback reason. */
export function accessSignature(view: {
  readonly fallback: FallbackReason | null
  readonly items: readonly GuestAccessItem[]
}): string {
  const items = view.items.map(
    (i) => `${i.accessPointId}:${i.isFallback ? 'f' : 'm'}:${i.code.kind}`,
  )
  return [view.fallback ?? 'none', ...items].join('|')
}

export function usePreparingRefresh(
  token: string,
  view: Parameters<typeof waitsForCode>[0] &
    Parameters<typeof accessSignature>[0],
): void {
  const router = useRouter()
  const isWaiting = waitsForCode(view)
  const signature = accessSignature(view)
  const shown = useRef(signature)
  useEffect(() => {
    shown.current = signature
  }, [signature])
  useEffect(() => {
    if (!isWaiting) return
    let checks = 0
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      checks += 1
      if (checks >= MAX_CHECKS) clearInterval(timer)
      void getGuestAccess({ data: { token } })
        .then(async (answer) => {
          if (
            answer.kind === 'ok' &&
            accessSignature(answer.view) !== shown.current
          )
            await router.invalidate()
        })
        .catch(() => {
          // No connection: the page keeps what it shows and checks again later.
        })
    }, RECHECK_MS)
    return () => clearInterval(timer)
  }, [isWaiting, token, router])
}
