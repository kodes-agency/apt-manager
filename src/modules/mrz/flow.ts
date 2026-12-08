// Step flow of the guided scan (no DOM). Only the code lines are read: the back of an ID card or the photo page of a
// passport, then the review. The code lines that read decide the document, so a passport shown after choosing
// "ID card" (or the other way round) is still reviewed as what it is.

export type FlowStep = 'choose' | 'back' | 'page' | 'review'
export type FlowDocument = 'id' | 'passport'

export interface Flow {
  readonly step: FlowStep
  readonly doc: FlowDocument | null
}

export type FlowEvent =
  | { readonly type: 'choose'; readonly doc: string }
  | { readonly type: 'mrzRead'; readonly format: string }
  | { readonly type: 'restart' }

export const INITIAL_FLOW: Flow = Object.freeze({ step: 'choose', doc: null })

const FIRST_STEP: Readonly<Record<FlowDocument, FlowStep>> = Object.freeze({
  id: 'back',
  passport: 'page',
})

const isFlowDocument = (doc: string): doc is FlowDocument =>
  Object.hasOwn(FIRST_STEP, doc)

/** The flow after an event; the same object when the event does not apply to the current step. */
export function nextFlow(state: Flow, event: FlowEvent): Flow {
  if (event.type === 'restart') return INITIAL_FLOW
  switch (state.step) {
    case 'choose':
      return event.type === 'choose' && isFlowDocument(event.doc)
        ? Object.freeze({ step: FIRST_STEP[event.doc], doc: event.doc })
        : state
    case 'back':
    case 'page':
      return event.type === 'mrzRead'
        ? Object.freeze({
            step: 'review',
            doc: event.format === 'TD3' ? 'passport' : 'id',
          })
        : state
    default:
      return state
  }
}
