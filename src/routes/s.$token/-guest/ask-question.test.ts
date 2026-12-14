import { describe, expect, test } from 'vitest'
import { askQuestionFor } from './ask-question'

describe('askQuestionFor', () => {
  test.each([
    [{ stage: 'before_arrival', nextStep: 'check_in' }, null],
    [{ stage: 'arrival_day', nextStep: 'check_in' }, 'askEarlyOrLate'],
    [{ stage: 'arrival_day', nextStep: 'see_code' }, 'askEarlyOrLate'],
    [{ stage: 'during_stay', nextStep: 'enjoy' }, 'askLate'],
    // The check-out card carries its own line, so the quiet one steps aside.
    [{ stage: 'during_stay', nextStep: 'check_out' }, null],
    [{ stage: 'after_stay', nextStep: 'thanks' }, null],
  ] as const)('%j gives %s', (home, question) => {
    expect(askQuestionFor(home)).toBe(question)
  })
})
