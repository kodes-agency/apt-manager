import { test } from 'node:test'
import assert from 'node:assert/strict'
import { INITIAL_FLOW, nextFlow } from '../src/flow.js'

const run = (events) => events.reduce(nextFlow, INITIAL_FLOW)
const read = (format) => ({ type: 'mrzRead', format })

test('the flow starts by asking which document the guest has', () => {
  assert.deepEqual(INITIAL_FLOW, { step: 'choose', doc: null })
  assert.ok(Object.isFrozen(INITIAL_FLOW))
})

test('an ID card is read from the code lines on its back, then the review shows: no front step', () => {
  assert.equal(run([{ type: 'choose', doc: 'id' }]).step, 'back')
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, read('TD1')]), { step: 'review', doc: 'id' })
})

test('a passport is read from the code lines on its photo page, then the review shows', () => {
  assert.equal(run([{ type: 'choose', doc: 'passport' }]).step, 'page')
  assert.deepEqual(run([{ type: 'choose', doc: 'passport' }, read('TD3')]), { step: 'review', doc: 'passport' })
})

test('the code lines decide the document: a passport shown for an ID card and the other way round', () => {
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, read('TD3')]), { step: 'review', doc: 'passport' })
  assert.deepEqual(run([{ type: 'choose', doc: 'passport' }, read('TD1')]), { step: 'review', doc: 'id' })
  assert.deepEqual(run([{ type: 'choose', doc: 'passport' }, read('TD2')]), { step: 'review', doc: 'id' })
})

test('the guest can restart from any step', () => {
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, { type: 'restart' }]), INITIAL_FLOW)
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, read('TD1'), { type: 'restart' }]), INITIAL_FLOW)
})

test('events that do not belong to the current step change nothing', () => {
  const back = run([{ type: 'choose', doc: 'id' }])
  const review = run([{ type: 'choose', doc: 'id' }, read('TD1')])
  assert.equal(nextFlow(back, { type: 'choose', doc: 'passport' }), back)
  assert.equal(nextFlow(review, read('TD3')), review)
  assert.equal(nextFlow(INITIAL_FLOW, read('TD1')), INITIAL_FLOW)
  assert.equal(nextFlow(INITIAL_FLOW, { type: 'choose', doc: 'licence' }), INITIAL_FLOW)
  assert.equal(nextFlow(back, { type: 'unknown' }), back)
})
