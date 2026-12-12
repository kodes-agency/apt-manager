// Keeps the access page's saved copy (public/sw.js) in step with what it shows. The page saves itself when it loads,
// and again whenever a door code or the backup code appears while it is open (the 30-second check, or "Code not
// working?"): those updates reload the page's data without a navigation, which the worker never sees, so without a
// new save the copy on the phone would still say "being prepared" when the guest is offline at the door.
// The home page also hands the worker the stay's page list after check-in (useStaySave), so the guides and the access
// page are on the phone before the guest first opens them.
import { useEffect, useRef, useState } from 'react'
import { saveForOffline, saveStayForOffline } from '#/pwa/save-for-offline'
import type { OfflineSaveResult } from '#/pwa/save-for-offline'
import { accessSignature } from './preparing-refresh'

export function useOfflineSave(
  view: Parameters<typeof accessSignature>[0],
): OfflineSaveResult | null {
  const [saved, setSaved] = useState<OfflineSaveResult | null>(null)
  const signature = accessSignature(view)
  // The signature last saved; null before the first save. Compared, not counted, so a repeated effect for the
  // same view (React's development double run) does not ask for a fresh save.
  const savedSignature = useRef<string | null>(null)
  useEffect(() => {
    const fresh =
      savedSignature.current !== null && savedSignature.current !== signature
    savedSignature.current = signature
    let isCurrent = true
    void saveForOffline({ fresh }).then((result) => {
      if (isCurrent) setSaved(result)
    })
    return () => {
      isCurrent = false
    }
  }, [signature])
  return saved
}

/**
 * After check-in, asks the phone to save the rest of the stay too (stay-pages.ts, decision 169). Keyed on the list
 * itself, so a re-render with the same pages sends nothing; the worker skips pages it saved recently, so a reload
 * costs no page loads either.
 */
export function useStaySave(pages: readonly string[]): void {
  const key = pages.join('\n')
  useEffect(() => {
    if (key === '') return
    void saveStayForOffline(key.split('\n'))
  }, [key])
}
