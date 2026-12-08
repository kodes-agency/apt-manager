import { describe, expect, test } from 'vitest'
import { INITIAL_FLOW, nextFlow } from './flow'
import type { Flow, FlowEvent } from './flow'

const run = (events: readonly FlowEvent[]): Flow =>
  events.reduce(nextFlow, INITIAL_FLOW)
const read = (format: string): FlowEvent => ({ type: 'mrzRead', format })

describe('scan flow', () => {
  test('starts by asking which document the guest has', () => {
    expect(INITIAL_FLOW).toEqual({ step: 'choose', doc: null })
    expect(Object.isFrozen(INITIAL_FLOW)).toBe(true)
  })
  test('an ID card is read from the code lines on its back, then the review shows: no front step', () => {
    expect(run([{ type: 'choose', doc: 'id' }]).step).toBe('back')
    expect(run([{ type: 'choose', doc: 'id' }, read('TD1')])).toEqual({
      step: 'review',
      doc: 'id',
    })
  })
  test('a passport is read from the code lines on its photo page, then the review shows', () => {
    expect(run([{ type: 'choose', doc: 'passport' }]).step).toBe('page')
    expect(run([{ type: 'choose', doc: 'passport' }, read('TD3')])).toEqual({
      step: 'review',
      doc: 'passport',
    })
  })
  test('the code lines decide the document: a passport shown for an ID card and the other way round', () => {
    expect(run([{ type: 'choose', doc: 'id' }, read('TD3')])).toEqual({
      step: 'review',
      doc: 'passport',
    })
    expect(run([{ type: 'choose', doc: 'passport' }, read('TD1')])).toEqual({
      step: 'review',
      doc: 'id',
    })
    expect(run([{ type: 'choose', doc: 'passport' }, read('TD2')])).toEqual({
      step: 'review',
      doc: 'id',
    })
  })
  test('the guest can restart from any step', () => {
    expect(run([{ type: 'choose', doc: 'id' }, { type: 'restart' }])).toEqual(
      INITIAL_FLOW,
    )
    expect(
      run([{ type: 'choose', doc: 'id' }, read('TD1'), { type: 'restart' }]),
    ).toEqual(INITIAL_FLOW)
  })
  test('events that do not belong to the current step change nothing', () => {
    const back = run([{ type: 'choose', doc: 'id' }])
    const review = run([{ type: 'choose', doc: 'id' }, read('TD1')])
    expect(nextFlow(back, { type: 'choose', doc: 'passport' })).toBe(back)
    expect(nextFlow(review, read('TD3'))).toBe(review)
    expect(nextFlow(INITIAL_FLOW, read('TD1'))).toBe(INITIAL_FLOW)
    expect(nextFlow(INITIAL_FLOW, { type: 'choose', doc: 'licence' })).toBe(
      INITIAL_FLOW,
    )
  })
})
