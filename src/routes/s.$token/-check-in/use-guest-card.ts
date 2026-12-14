// The state and actions of one guest's card (GuestCard.tsx): the values typed or scanned, the fields the guest has
// left, the Save guest press, the screen showing, and the saver that keeps the draft on the server as the guest goes.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { CheckInFormView } from '#/server/guest/check-in'
import { changedCard } from './card-change'
import type { ChangeableField } from './card-change'
import { cardWith, shownIssues } from './form-model'
import type { CardValues } from './form-model'
import type { ScanSuggestions } from './scanner'
import { useCardView } from './use-card-view'
import { useGuestSaver } from './use-guest-saver'

export interface GuestCardOptions {
  readonly token: string
  readonly form: CheckInFormView
  readonly isLead: boolean
  readonly guestId: string | null
  readonly initial?: CardValues
  readonly suggestions?: ScanSuggestions
  readonly onConfirmed: () => void
  readonly onUnavailable: () => void
}

/** The card's values, also in a ref: a save started by leaving a field reads the latest ones, not a render's. */
function useCardValues(start: () => CardValues) {
  const [values, setValues] = useState<CardValues>(start)
  const valuesRef = useRef(values)
  // The issuing country this card filled in for the guest, while the guest has not changed it.
  const suggestedCountry = useRef<string | null>(null)
  function update(next: CardValues) {
    valuesRef.current = next
    setValues(next)
  }
  function change(field: ChangeableField, value: string) {
    const changed = changedCard(
      valuesRef.current,
      field,
      value,
      suggestedCountry.current,
    )
    suggestedCountry.current = changed.suggestedCountry
    update(changed.values)
  }
  return { values, valuesRef, update, change }
}

/** The Save guest press: the button is busy, and a card with errors moves the focus to their list. */
function useCardConfirm(
  confirm: (values: CardValues) => Promise<string>,
  onConfirmed: () => void,
) {
  const [attempted, setAttempted] = useState(false)
  // Only the Save guest press makes the button busy: a draft saved on blur must not swallow the click that caused it.
  const [isConfirming, setIsConfirming] = useState(false)
  const summaryRef = useRef<HTMLDivElement>(null)
  async function submit(event: FormEvent, values: CardValues) {
    event.preventDefault()
    setAttempted(true)
    setIsConfirming(true)
    const result = await confirm(values)
    setIsConfirming(false)
    if (result === 'confirmed') onConfirmed()
    else if (result === 'errors') summaryRef.current?.focus()
  }
  return { attempted, isConfirming, summaryRef, submit }
}

export function useGuestCard(options: GuestCardOptions) {
  const { suggestions, onUnavailable } = options
  const card = useCardValues(() =>
    cardWith({ ...options.initial, ...suggestions }),
  )
  const { valuesRef } = card
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const screen = useCardView(suggestions === undefined ? 'about' : 'review')
  // Scans applied to this card: each one saves the draft, so a reload keeps what the scan filled in.
  const [scans, setScans] = useState(suggestions === undefined ? 0 : 1)
  const saver = useGuestSaver({
    token: options.token,
    isLead: options.isLead,
    guestId: options.guestId,
    entryMethod: scans === 0 ? 'typed' : 'scanned',
    asked: options.form,
  })
  const { saveDraft } = saver
  const confirming = useCardConfirm(saver.confirm, options.onConfirmed)
  const { attempted } = confirming

  useEffect(() => {
    if (saver.state.problem === 'unavailable') onUnavailable()
  }, [saver.state.problem, onUnavailable])
  // After the render that switched the entry method to 'scanned', so the draft is saved as scanned.
  useEffect(() => {
    if (scans > 0) void saveDraft(valuesRef.current)
  }, [scans, saveDraft, valuesRef])

  const errors = useMemo(
    () => shownIssues(saver.state.errors, touched, attempted),
    [saver.state.errors, touched, attempted],
  )
  const warnings = useMemo(
    () => shownIssues(saver.state.warnings, touched, attempted),
    [saver.state.warnings, touched, attempted],
  )

  /** A scan's values replace what the card had; the guest checks them in a list (they show as touched). */
  function applyScan(scanned: ScanSuggestions) {
    card.update({ ...valuesRef.current, ...scanned })
    setTouched((previous) => new Set([...previous, ...Object.keys(scanned)]))
    setScans((count) => count + 1)
    screen.setView('review')
  }
  /**
   * "No date of issue printed": the date it stands for is emptied, never filled with a made-up one. Saved at once,
   * because a tapped checkbox is not focused on every phone, so leaving it may never fire.
   */
  function markIssueDateNotPrinted(isNotPrinted: boolean) {
    const current = valuesRef.current
    const next = {
      ...current,
      issueDateNotPrinted: isNotPrinted ? 'yes' : '',
      documentIssuedOn: isNotPrinted ? '' : current.documentIssuedOn,
    }
    card.update(next)
    setTouched((previous) => new Set(previous).add('documentIssuedOn'))
    void saver.saveDraft(next)
  }
  function leave(name: string) {
    setTouched((previous) => new Set(previous).add(name))
    void saver.saveDraft(valuesRef.current)
  }

  return {
    ...screen,
    ...confirming,
    submit: (event: FormEvent) => confirming.submit(event, valuesRef.current),
    values: card.values,
    change: card.change,
    saverState: saver.state,
    scans,
    errors,
    warnings,
    applyScan,
    markIssueDateNotPrinted,
    leave,
  }
}
