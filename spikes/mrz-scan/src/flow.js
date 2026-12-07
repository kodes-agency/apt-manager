// Pure step flow of the guided scan (no DOM). Only the code lines are read: the back of an ID card or the photo page
// of a passport, then the review. The code lines that read decide the document, so a passport shown after choosing
// "ID card" (or the other way round) is still reviewed as what it is.

/**
 * @typedef {'choose' | 'back' | 'page' | 'review'} Step
 * @typedef {{ step: Step, doc: 'id' | 'passport' | null }} Flow
 * @typedef {{ type: 'choose', doc: string } | { type: 'mrzRead', format: string } | { type: 'restart' }} FlowEvent
 */

/** @type {Readonly<Flow>} */
export const INITIAL_FLOW = Object.freeze({ step: 'choose', doc: null })

const FIRST_STEP = Object.freeze({ id: 'back', passport: 'page' })

/**
 * The flow after an event; the same object when the event does not apply to the current step.
 * @param {Readonly<Flow>} state
 * @param {FlowEvent} event
 * @returns {Readonly<Flow>}
 */
export function nextFlow(state, event) {
  if (event.type === 'restart') return INITIAL_FLOW
  switch (state.step) {
    case 'choose':
      return event.type === 'choose' && Object.hasOwn(FIRST_STEP, event.doc)
        ? Object.freeze({ step: FIRST_STEP[event.doc], doc: event.doc })
        : state
    case 'back':
    case 'page':
      return event.type === 'mrzRead'
        ? Object.freeze({ step: 'review', doc: event.format === 'TD3' ? 'passport' : 'id' })
        : state
    default:
      return state
  }
}
