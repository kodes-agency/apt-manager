// Which screen of a guest's card is showing (card-parts.ts), and where the focus goes when it changes: keyboard and
// screen reader users land on the new screen's title, or on the field they asked for.
import { useEffect, useRef, useState } from 'react'
import type { CardPart, CardView } from './card-parts'

export function useCardView(initial: CardView) {
  const [view, setView] = useState<CardView>(initial)
  const titleRef = useRef<HTMLDivElement>(null)
  // A field to focus once its screen is showing (from the list of fields that need attention).
  const pendingFocus = useRef<string | null>(null)
  const isFirstView = useRef(true)

  useEffect(() => {
    if (isFirstView.current) {
      isFirstView.current = false
      return
    }
    if (pendingFocus.current === null) {
      titleRef.current?.focus()
      return
    }
    document.getElementById(pendingFocus.current)?.focus()
    pendingFocus.current = null
  }, [view])

  /** Focus the input `id`, first showing `part`, the screen it is on. */
  function showField(id: string, part: CardPart) {
    if (view === part) {
      document.getElementById(id)?.focus()
      return
    }
    pendingFocus.current = id
    setView(part)
  }

  return { view, setView, titleRef, showField }
}
