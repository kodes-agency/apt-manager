// Saving one guest card on the server: a draft as the guest leaves each field (decision 92), and "Save guest" at the
// end. Calls go one after another, so the first draft's id is known before the next save or the confirm, and a slow
// answer never overwrites a newer one. Plain code (no React): the server calls come in as arguments and the state goes
// out through `onState`, so the ordering and the outcomes are tested without a page (use-guest-saver.ts is the React
// side). Nothing personal is logged here.
import type { GuestOutcome } from '#/server/guest/check-in'
import { identityPayload, isBlank, ownDates } from './form-model'
import type { CardValues, Issue, PayloadRules } from './form-model'
import { afterNoDraft, sendResultOf } from './saver-result'
import type { ConfirmResult, DraftSend } from './saver-result'
import { createSerialQueue } from './serial-queue'

export type { ConfirmResult }

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed'
/** Why the card cannot go on, besides field problems. */
export type CardProblem =
  | 'unavailable'
  /** The stay was being written elsewhere: nothing saved, the card keeps its values, the next try sends them. */
  | 'busy'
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

export const SAVER_START: SaverState = {
  status: 'idle',
  errors: [],
  warnings: [],
  problem: null,
}

/** What a save or a confirm sends: the card's identity and the guest's own dates, with the stay's token. */
interface CardBody {
  readonly token: string
  readonly identity: Record<string, string>
  readonly arrivalOn: string | null
  readonly departureOn: string | null
}

export interface SaveRequest extends CardBody {
  readonly entryMethod: 'typed' | 'scanned'
  /** The first save of a card says whether it is the lead guest; later saves name the guest instead. */
  readonly isLead?: boolean
  readonly guestId?: string
}

export interface ConfirmRequest extends CardBody {
  readonly guestId: string
  readonly entryMethod: 'typed' | 'scanned'
}

/** The server calls and the way out for the state. Both calls may throw (no connection). */
export interface SaverPorts {
  readonly save: (request: SaveRequest) => Promise<GuestOutcome>
  readonly confirm: (request: ConfirmRequest) => Promise<GuestOutcome>
  readonly onState: (state: SaverState) => void
}

/** What the card asks right now; read afresh at every call, since the page may change it between saves. */
export interface SaverSettings {
  readonly token: string
  readonly isLead: boolean
  readonly entryMethod: 'typed' | 'scanned'
  /** Which fields the card asks; fields not asked are left out of every save. */
  readonly asked: PayloadRules
}

export interface GuestSaver {
  readonly saveDraft: (values: CardValues) => Promise<void>
  readonly confirm: (values: CardValues) => Promise<ConfirmResult>
}

export function problemOf(outcome: GuestOutcome): CardProblem | null {
  switch (outcome.kind) {
    case 'unavailable':
      return 'unavailable'
    case 'busy':
      return 'busy'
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

/** The state a server answer leaves on the screen. */
export function stateAfter(outcome: GuestOutcome): SaverState {
  if (outcome.kind === 'ok') {
    return {
      status: 'saved',
      errors: outcome.errors,
      warnings: outcome.warnings,
      problem: null,
    }
  }
  if (outcome.kind === 'invalid') {
    return {
      status: 'idle',
      errors: outcome.issues,
      warnings: [],
      problem: null,
    }
  }
  return { ...SAVER_START, status: 'failed', problem: problemOf(outcome) }
}

export function createGuestSaver(
  ports: SaverPorts,
  settings: () => SaverSettings,
  /** The guest's id when a draft already exists on the server. */
  initialGuestId: string | null,
): GuestSaver {
  const queue = createSerialQueue()
  let guestId = initialGuestId
  // The card as last saved, so an unchanged card is not sent again.
  let lastSent = ''
  let state = SAVER_START

  function emit(next: SaverState): void {
    state = next
    ports.onState(state)
  }
  const markStatus = (status: SaveStatus) => emit({ ...state, status })

  const bodyOf = (current: SaverSettings, values: CardValues): CardBody => ({
    token: current.token,
    identity: identityPayload(values, current.asked),
    ...ownDates(values),
  })

  /** Sends the draft when it changed; says what came of it, so "Save guest" can tell a refusal from a blank card. */
  function sendDraft(values: CardValues): Promise<DraftSend> {
    const current = settings()
    const body = bodyOf(current, values)
    const payload = JSON.stringify(body)
    if (isBlank(values) || payload === lastSent)
      return Promise.resolve('skipped')
    return queue.enqueue(async (): Promise<DraftSend> => {
      markStatus('saving')
      try {
        const outcome = await ports.save({
          ...body,
          entryMethod: current.entryMethod,
          ...(guestId === null ? { isLead: current.isLead } : { guestId }),
        })
        if (outcome.kind === 'ok') {
          guestId = outcome.guest.id
          lastSent = payload
        }
        emit(stateAfter(outcome))
        return sendResultOf(outcome)
      } catch {
        markStatus('failed')
        return sendResultOf({ kind: 'threw' })
      }
    })
  }

  async function saveDraft(values: CardValues): Promise<void> {
    await sendDraft(values)
  }

  async function confirm(values: CardValues): Promise<ConfirmResult> {
    const current = settings()
    const sent = await sendDraft(values)
    return queue.enqueue(async (): Promise<ConfirmResult> => {
      if (guestId === null) {
        const { result, showsRequired } = afterNoDraft(sent)
        // A blank card: the server's own list of what is missing applies. A typed card keeps what its save said.
        if (showsRequired)
          emit({
            ...SAVER_START,
            errors: [{ field: 'citizenship', code: 'required' }],
          })
        return result
      }
      markStatus('saving')
      try {
        const outcome = await ports.confirm({
          ...bodyOf(current, values),
          guestId,
          entryMethod: current.entryMethod,
        })
        emit(stateAfter(outcome))
        if (outcome.kind === 'ok') return 'confirmed'
        return outcome.kind === 'invalid' ? 'errors' : 'problem'
      } catch {
        markStatus('failed')
        return 'problem'
      }
    })
  }

  return { saveDraft, confirm }
}
