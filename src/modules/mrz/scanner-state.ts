// What the live scanner reports to the screen, and the bookkeeping behind it (the state, the step of the guided flow
// and the session). Shared by the scanner (live-scanner.ts) and its reads (scanner-reads.ts). Browser-only.
import { INITIAL_FLOW, nextFlow } from './flow'
import type { Flow, FlowDocument, FlowEvent } from './flow'
import type { Hint } from './guide'

/** What the hint line says. The guide hints (guide.ts) plus the scanner's own moments. */
export type ScanHint =
  | Hint
  | 'starting'
  | 'preparing'
  | 'detail'
  | 'manual'
  | 'manualFailed'
  | 'failed'

export interface ScannerState {
  /** 'starting': waiting for the camera (and the permission prompt). 'done': captured, closing. */
  readonly step: 'idle' | 'starting' | 'scanning' | 'done'
  readonly doc: FlowDocument | null
  readonly hint: ScanHint
  /** Loading progress of the reader, 0-100, while the hint is 'preparing'. */
  readonly progress: number | null
  readonly guide: 'searching' | 'ready' | 'success'
  readonly canShutter: boolean
  readonly canRetry: boolean
  readonly torch: 'none' | 'off' | 'on'
}

export const IDLE_STATE: ScannerState = Object.freeze({
  step: 'idle',
  doc: null,
  hint: 'starting',
  progress: null,
  guide: 'searching',
  canShutter: false,
  canRetry: false,
  torch: 'none',
})

/** The scanner's own bookkeeping: the state the screen sees, the step of the guided flow, and the session. */
export interface ScannerStatus {
  /** Change the state and tell the screen. */
  readonly set: (changes: Partial<ScannerState>) => void
  /** The flow's first step for the chosen document. */
  readonly begin: (doc: FlowDocument) => void
  readonly advance: (event: FlowEvent) => void
  readonly onPassportPage: () => boolean
  readonly onCodeLineStep: () => boolean
  /** A check that stays true until the next end(): late work of an earlier session drops itself with it. */
  readonly session: () => () => boolean
  /** End the session: back to the idle state and the flow's start, without telling the screen. */
  readonly end: () => void
}

export function createScannerStatus(
  onState: (state: ScannerState) => void,
): ScannerStatus {
  let state = IDLE_STATE
  let flow: Flow = INITIAL_FLOW
  // Bumped by every start and close: a camera start that finishes after the guest closed the scanner is dropped.
  let sessionId = 0
  return {
    set: (changes) => {
      state = Object.freeze({ ...state, ...changes })
      onState(state)
    },
    begin: (doc) => {
      flow = nextFlow(INITIAL_FLOW, { type: 'choose', doc })
    },
    advance: (event) => {
      flow = nextFlow(flow, event)
    },
    onPassportPage: () => flow.step === 'page',
    onCodeLineStep: () => flow.step === 'back' || flow.step === 'page',
    session: () => {
      const id = sessionId
      return () => id === sessionId
    },
    end: () => {
      sessionId += 1
      flow = INITIAL_FLOW
      state = IDLE_STATE
    },
  }
}
