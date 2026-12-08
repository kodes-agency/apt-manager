// "Code not working?" judged by the phone's clock (GST-4): the page gets the window when it loads and offers the button
// once the clock is inside it, re-checked every minute and whenever the page comes back to the screen, so a page
// opened in the morning (or the copy saved offline) offers it at check-in time without a reload. The server still
// decides at press time and answers "not available" outside the window.
// A phone whose clock runs late (set by hand, roaming) is corrected by the offset to the server's clock measured when
// the view arrives (GR-5). Only forward: a view shown later than the server made it (a saved copy opened offline, a
// slow load) would otherwise move the clock back by hours; a phone that runs fast may offer the button early, and the
// server then answers "not available".
import { useCallback, useEffect, useRef, useState } from 'react'

export interface ReportWindow {
  readonly startsAt: Date
  readonly endsAt: Date
}

const RECHECK_MS = 60_000

/** How far the phone's clock runs behind the server's (ms), measured when the view arrived; never negative. */
export function clockOffsetMs(serverNow: Date, phoneNowAtLoad: number): number {
  return Math.max(0, serverNow.getTime() - phoneNowAtLoad)
}

/** Whether the phone's `now` (ms since the epoch), moved by `offsetMs`, is inside the window. */
export function isReportOpenAt(
  window: ReportWindow | null,
  now: number,
  offsetMs = 0,
): boolean {
  const serverNow = now + offsetMs
  return (
    window !== null &&
    serverNow >= window.startsAt.getTime() &&
    serverNow < window.endsAt.getTime()
  )
}

/**
 * The button's state: the server's answer while rendering (so the first render matches the server's HTML), then the
 * phone's clock. `recheck` reads the clock again (when the dialog opens).
 */
export function useReportOpen(
  window: ReportWindow | null,
  atLoad: boolean,
  serverNow: Date,
): { readonly isOpen: boolean; readonly recheck: () => void } {
  const [isOpen, setIsOpen] = useState(atLoad)
  const offset = useRef(0)
  const recheck = useCallback(() => {
    setIsOpen(isReportOpenAt(window, Date.now(), offset.current))
  }, [window])
  const serverNowMs = serverNow.getTime()
  // Measured when a view arrives (the first render on the phone, and each reload of the view).
  useEffect(() => {
    offset.current = clockOffsetMs(new Date(serverNowMs), Date.now())
  }, [serverNowMs])
  useEffect(() => {
    recheck()
    const timer = setInterval(recheck, RECHECK_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [recheck])
  return { isOpen, recheck }
}
