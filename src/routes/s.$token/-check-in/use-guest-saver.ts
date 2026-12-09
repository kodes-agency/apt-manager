// The React side of saving a guest card (the rules and the order of the calls are in guest-saver.ts): it owns the
// saver's state for the page and gives the saver the server calls. Nothing personal is logged here.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  confirmCheckInGuestCard,
  getCheckInDraft,
  saveCheckInGuest,
} from '#/server/guest/check-in'
import { cardWith } from './form-model'
import type { CardValues, PayloadRules } from './form-model'
import { SAVER_START, createGuestSaver } from './guest-saver'
import type { SaverSettings, SaverState } from './guest-saver'

export type {
  CardProblem,
  ConfirmResult,
  SaveStatus,
  SaverState,
} from './guest-saver'

interface SaverOptions {
  readonly token: string
  readonly isLead: boolean
  /** The guest's id when a draft already exists on the server. */
  readonly guestId: string | null
  readonly entryMethod: 'typed' | 'scanned'
  /** Which fields the card asks; fields not asked are left out of every save. */
  readonly asked: PayloadRules
}

export function useGuestSaver(options: SaverOptions) {
  const [state, setState] = useState<SaverState>(SAVER_START)
  // The latest options, so the saver (made once, for the life of the card) always reads the current ones.
  const settings = useRef<SaverSettings>(options)
  useEffect(() => {
    settings.current = options
  }, [options])
  const [saver] = useState(() =>
    createGuestSaver(
      {
        save: (request) => saveCheckInGuest({ data: request }),
        confirm: (request) => confirmCheckInGuestCard({ data: request }),
        onState: setState,
      },
      () => settings.current,
      options.guestId,
    ),
  )
  return useMemo(
    () => ({ state, saveDraft: saver.saveDraft, confirm: saver.confirm }),
    [state, saver],
  )
}

/** Loads a draft guest's saved card for a return through the link. Null when it cannot be read. */
export async function fetchDraft(
  token: string,
  guestId: string,
): Promise<CardValues | null> {
  try {
    const outcome = await getCheckInDraft({ data: { token, guestId } })
    if (outcome.kind !== 'ok') return null
    return cardWith({
      ...outcome.values,
      arrivalOn: outcome.arrivalOn ?? '',
      departureOn: outcome.departureOn ?? '',
    })
  } catch {
    return null
  }
}
