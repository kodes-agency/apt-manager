// A guest card that continues a draft saved on the server: the saved values are fetched first (so a reload loses
// nothing, decision 92), then the card opens with them. A new guest opens at once.
import { useEffect, useState } from 'react'
import { LoadingText } from '#/ui'
import { GuestCard } from './GuestCard'
import type { GuestCardProps } from './GuestCard'
import { fetchDraft } from './use-guest-saver'
import type { CardValues } from './form-model'

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly initial: CardValues | undefined }

export function DraftCard(props: Omit<GuestCardProps, 'initial'>) {
  const { token, guestId } = props
  const [loaded, setLoaded] = useState<Loaded>(
    guestId === null
      ? { kind: 'ready', initial: undefined }
      : { kind: 'loading' },
  )
  useEffect(() => {
    if (guestId === null) return
    let isCurrent = true
    void fetchDraft(token, guestId).then((initial) => {
      if (isCurrent) setLoaded({ kind: 'ready', initial: initial ?? undefined })
    })
    return () => {
      isCurrent = false
    }
  }, [token, guestId])
  return loaded.kind === 'loading' ? (
    <LoadingText />
  ) : (
    <GuestCard {...props} initial={loaded.initial} />
  )
}
