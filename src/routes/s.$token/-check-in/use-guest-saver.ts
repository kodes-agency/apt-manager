// Saving one guest card on the server: a draft as the guest leaves each field (decision 92), and "Save guest" at the
// end. Calls go one after another, so the first draft's id is known before the next save or the confirm, and a slow
// answer never overwrites a newer one. Nothing personal is logged here.
import { useCallback, useMemo, useRef, useState } from 'react'
import {
  confirmCheckInGuestCard,
  getCheckInDraft,
  saveCheckInGuest,
} from '#/server/guest/check-in'
import type { GuestOutcome } from '#/server/guest/check-in'
import { identityPayload, isBlank, ownDates, cardWith } from './form-model'
import type { CardValues, Issue, PayloadRules } from './form-model'
import { afterNoDraft, sendResultOf } from './saver-result'
import type { ConfirmResult, DraftSend } from './saver-result'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed'
/** Why the card cannot go on, besides field problems. */
export type CardProblem =
  | 'unavailable'
  | 'lead_exists'
  | 'too_many_guests'
  | 'guest_not_found'
  | 'guest_confirmed'
  | 'other'

export interface SaverState {
  readonly status: SaveStatus
  readonly errors: readonly Issue[]
  readonly warnings: readonly Issue[]
  readonly problem: CardProblem | null
}

const START: SaverState = {
  status: 'idle',
  errors: [],
  warnings: [],
  problem: null,
}

export type { ConfirmResult }

interface SaverOptions {
  readonly token: string
  readonly isLead: boolean
  /** The guest's id when a draft already exists on the server. */
  readonly guestId: string | null
  readonly entryMethod: 'typed' | 'scanned'
  /** Which fields the card asks; fields not asked are left out of every save. */
  readonly asked: PayloadRules
}

function problemOf(outcome: GuestOutcome): CardProblem | null {
  switch (outcome.kind) {
    case 'unavailable':
      return 'unavailable'
    case 'refused':
      return outcome.reason === 'lead_exists' ||
        outcome.reason === 'too_many_guests' ||
        outcome.reason === 'guest_not_found' ||
        outcome.reason === 'guest_confirmed'
        ? outcome.reason
        : 'other'
    default:
      return null
  }
}

export function useGuestSaver(options: SaverOptions) {
  const { token, isLead, entryMethod, asked } = options
  const guestIdRef = useRef(options.guestId)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const lastSent = useRef('')
  const [state, setState] = useState<SaverState>(START)

  const enqueue = useCallback(<T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(work, work)
    queue.current = next.catch(() => undefined)
    return next
  }, [])

  const body = useCallback(
    (values: CardValues) => ({
      token,
      identity: identityPayload(values, asked),
      ...ownDates(values),
    }),
    [token, asked],
  )

  const apply = useCallback((outcome: GuestOutcome) => {
    const problem = problemOf(outcome)
    if (outcome.kind === 'ok') {
      setState({
        status: 'saved',
        errors: outcome.errors,
        warnings: outcome.warnings,
        problem: null,
      })
    } else if (outcome.kind === 'invalid') {
      setState({
        status: 'idle',
        errors: outcome.issues,
        warnings: [],
        problem: null,
      })
    } else {
      setState({ ...START, status: 'failed', problem })
    }
  }, [])

  /** Sends the draft when it changed; says what came of it, so "Save guest" can tell a refusal from a blank card. */
  const sendDraft = useCallback(
    (values: CardValues): Promise<DraftSend> => {
      const payload = JSON.stringify(body(values))
      if (isBlank(values) || payload === lastSent.current)
        return Promise.resolve('skipped')
      return enqueue(async (): Promise<DraftSend> => {
        setState((previous) => ({ ...previous, status: 'saving' }))
        try {
          const outcome = await saveCheckInGuest({
            data: {
              ...body(values),
              entryMethod,
              ...(guestIdRef.current === null
                ? { isLead }
                : { guestId: guestIdRef.current }),
            },
          })
          if (outcome.kind === 'ok') {
            guestIdRef.current = outcome.guest.id
            lastSent.current = payload
          }
          apply(outcome)
          return sendResultOf(outcome)
        } catch {
          setState((previous) => ({ ...previous, status: 'failed' }))
          return sendResultOf({ kind: 'threw' })
        }
      })
    },
    [apply, body, enqueue, entryMethod, isLead],
  )

  const saveDraft = useCallback(
    async (values: CardValues): Promise<void> => {
      await sendDraft(values)
    },
    [sendDraft],
  )

  const confirm = useCallback(
    async (values: CardValues): Promise<ConfirmResult> => {
      const sent = await sendDraft(values)
      return enqueue(async (): Promise<ConfirmResult> => {
        const guestId = guestIdRef.current
        if (guestId === null) {
          const { result, showsRequired } = afterNoDraft(sent)
          // A blank card: the server's own list of what is missing applies. A typed card keeps what its save said.
          if (showsRequired)
            setState({
              ...START,
              errors: [{ field: 'citizenship', code: 'required' }],
            })
          return result
        }
        setState((previous) => ({ ...previous, status: 'saving' }))
        try {
          const outcome = await confirmCheckInGuestCard({
            data: { ...body(values), guestId, entryMethod },
          })
          apply(outcome)
          if (outcome.kind === 'ok') return 'confirmed'
          return outcome.kind === 'invalid' ? 'errors' : 'problem'
        } catch {
          setState((previous) => ({ ...previous, status: 'failed' }))
          return 'problem'
        }
      })
    },
    [apply, body, enqueue, entryMethod, sendDraft],
  )

  return useMemo(
    () => ({ state, saveDraft, confirm }),
    [state, saveDraft, confirm],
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
