// The state and the save of the access point form: the chosen way in, when it is shown, the apartment (which narrows
// the guides on offer) and the issues the server named.
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { saveAccessPointFn } from '#/server/admin/access-points'
import type { GuideOption } from '#/server/admin/access-points-work'
import { defaultShowFrom } from './access-point-defaults'
import { methodOf, showFromOf } from './access-point-labels'
import type { Point } from './access-point-labels'
import { readAccessPointValues } from './access-point-values'
import { isSuccess } from '../-shared/action-line'
import { useAdminAction } from '../-shared/use-admin-action'

const SAVE_REFUSALS: Readonly<Record<string, string>> = {
  unknown_apartment: 'That apartment is not known.',
  unknown_guide: 'That guide no longer exists.',
  not_found: 'This access point no longer exists.',
}

export function useAccessPointForm(
  point: Point | null,
  guides: readonly GuideOption[],
  onDone: () => void,
) {
  const { isBusy, line, run, clear } = useAdminAction({ refresh: true })
  const [method, setMethod] = useState<Point['method']>(
    point?.method ?? 'provider_code',
  )
  // A new point starts with the default for its way in, until the owner picks one; an existing point keeps its own.
  const [showFrom, setShowFrom] = useState<Point['showFrom']>(
    point?.showFrom ?? defaultShowFrom(point?.method ?? 'provider_code'),
  )
  const [isShowFromPicked, setIsShowFromPicked] = useState(point !== null)
  const [apartmentId, setApartmentId] = useState(point?.apartmentId ?? '')
  const [issues, setIssues] = useState<Readonly<Record<string, string>>>({})
  // Only the guides this point's guests can ever see: shared ones and the point's apartment's.
  const guideOptions = guides.filter(
    (guide) => guide.apartmentId === null || guide.apartmentId === apartmentId,
  )
  const chooseMethod = (value: string) => {
    const next = methodOf(value)
    setMethod(next)
    if (!isShowFromPicked) setShowFrom(defaultShowFrom(next))
  }
  const chooseShowFrom = (value: string) => {
    setIsShowFromPicked(true)
    setShowFrom(showFromOf(value))
  }
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = readAccessPointValues(
      new FormData(event.currentTarget),
      method,
    )
    void run(async () => {
      const outcome = await saveAccessPointFn({
        data: { id: point?.id ?? null, values },
      })
      if (!outcome.ok) {
        setIssues(outcome.issues)
        return {
          tone: 'danger',
          text:
            SAVE_REFUSALS[outcome.kind] ??
            'Nothing was saved. Check the marked fields.',
        }
      }
      setIssues({})
      return { tone: 'success', text: 'Saved.' }
    }).then((saved) => {
      // Closed once the list shows the saved point (the hook reloads it first).
      if (isSuccess(saved)) onDone()
    })
  }
  return {
    isBusy,
    line,
    clear,
    method,
    showFrom,
    apartmentId,
    setApartmentId,
    issues,
    guideOptions,
    chooseMethod,
    chooseShowFrom,
    submit,
  }
}
