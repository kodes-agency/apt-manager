// The check-in page's copy of the form view: it starts from what the route loaded and is read again after each change
// (a saved card, accepted rules). A link that stops working on a re-read switches the page to the generic page.
import { useCallback, useState } from 'react'
import { getCheckInForm } from '#/server/guest/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import type { Refreshed } from './check-in-steps'

export function useCheckInForm(token: string, initial: CheckInFormView) {
  const [form, setForm] = useState(initial)
  const [isUnavailable, setIsUnavailable] = useState(false)

  // A failed re-read is told to the caller, which shows the general error instead of moving on with old data.
  const refresh = useCallback(async (): Promise<Refreshed> => {
    let outcome: Awaited<ReturnType<typeof getCheckInForm>>
    try {
      outcome = await getCheckInForm({ data: { token } })
    } catch {
      return 'failed'
    }
    if (outcome.kind !== 'ok') {
      setIsUnavailable(true)
      return 'unavailable'
    }
    setForm(outcome.form)
    return 'ok'
  }, [token])
  const onUnavailable = useCallback(() => setIsUnavailable(true), [])

  return { form, isUnavailable, refresh, onUnavailable }
}
