// Pure step flow of the guided scan (no DOM). ID card: code-line side (back), turn over, front. Passport: the data
// page; a Bulgarian one stays on it to read the Cyrillic names. The code lines that read decide the document, so a
// passport shown after choosing "ID card" (or the other way round) still takes the right path.

/**
 * @typedef {'choose' | 'back' | 'page' | 'flip' | 'front' | 'pageNames' | 'review'} Step
 * @typedef {{ step: Step, doc: 'id' | 'passport' | null, bulgarian: boolean }} Flow
 * @typedef {{ type: 'choose', doc: string } | { type: 'mrzRead', format: string, bulgarian: boolean }
 *   | { type: 'flipped' } | { type: 'frontDone' } | { type: 'skip' } | { type: 'restart' }} FlowEvent
 */

/** @type {Readonly<Flow>} */
export const INITIAL_FLOW = Object.freeze({ step: 'choose', doc: null, bulgarian: false })

const FIRST_STEP = Object.freeze({ id: 'back', passport: 'page' })

/** @returns {Readonly<Flow>} */
function afterMrz({ format, bulgarian }) {
  if (format === 'TD3') return Object.freeze({ step: bulgarian ? 'pageNames' : 'review', doc: 'passport', bulgarian })
  return Object.freeze({ step: 'flip', doc: 'id', bulgarian })
}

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
        ? Object.freeze({ step: FIRST_STEP[event.doc], doc: event.doc, bulgarian: false })
        : state
    case 'back':
    case 'page':
      return event.type === 'mrzRead' ? afterMrz(event) : state
    case 'flip':
      return event.type === 'flipped' ? Object.freeze({ ...state, step: 'front' }) : state
    case 'front':
    case 'pageNames':
      return event.type === 'frontDone' || event.type === 'skip' ? Object.freeze({ ...state, step: 'review' }) : state
    default:
      return state
  }
}
