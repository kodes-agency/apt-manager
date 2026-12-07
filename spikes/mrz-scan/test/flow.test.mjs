import { test } from 'node:test'
import assert from 'node:assert/strict'
import { INITIAL_FLOW, nextFlow } from '../src/flow.js'

const run = (events) => events.reduce(nextFlow, INITIAL_FLOW)
const td1 = (bulgarian) => ({ type: 'mrzRead', format: 'TD1', bulgarian })
const td3 = (bulgarian) => ({ type: 'mrzRead', format: 'TD3', bulgarian })

test('the flow starts by asking which document the guest has', () => {
  assert.deepEqual(INITIAL_FLOW, { step: 'choose', doc: null, bulgarian: false })
  assert.ok(Object.isFrozen(INITIAL_FLOW))
})

test('an ID card is read back first, then turned over for the front', () => {
  assert.equal(run([{ type: 'choose', doc: 'id' }]).step, 'back')
  assert.equal(run([{ type: 'choose', doc: 'id' }, td1(true)]).step, 'flip')
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, td1(true), { type: 'flipped' }]), { step: 'front', doc: 'id', bulgarian: true })
  assert.equal(run([{ type: 'choose', doc: 'id' }, td1(false), { type: 'flipped' }, { type: 'frontDone' }]).step, 'review')
})

test('a passport has one page; a Bulgarian one stays on it to read the Cyrillic names', () => {
  assert.equal(run([{ type: 'choose', doc: 'passport' }]).step, 'page')
  assert.equal(run([{ type: 'choose', doc: 'passport' }, td3(false)]).step, 'review')
  assert.equal(run([{ type: 'choose', doc: 'passport' }, td3(true)]).step, 'pageNames')
  assert.equal(run([{ type: 'choose', doc: 'passport' }, td3(true), { type: 'frontDone' }]).step, 'review')
})

test('the code lines decide the document: a passport shown for an ID card and the other way round', () => {
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, td3(false)]), { step: 'review', doc: 'passport', bulgarian: false })
  assert.deepEqual(run([{ type: 'choose', doc: 'passport' }, td1(false)]), { step: 'flip', doc: 'id', bulgarian: false })
  assert.equal(run([{ type: 'choose', doc: 'passport' }, { type: 'mrzRead', format: 'TD2', bulgarian: false }]).step, 'flip')
})

test('the guest can skip the front, and restart from any step', () => {
  assert.equal(run([{ type: 'choose', doc: 'id' }, td1(true), { type: 'flipped' }, { type: 'skip' }]).step, 'review')
  assert.deepEqual(run([{ type: 'choose', doc: 'id' }, td1(true), { type: 'restart' }]), INITIAL_FLOW)
})

test('events that do not belong to the current step change nothing', () => {
  const back = run([{ type: 'choose', doc: 'id' }])
  assert.equal(nextFlow(back, { type: 'flipped' }), back)
  assert.equal(nextFlow(back, { type: 'frontDone' }), back)
  assert.equal(nextFlow(INITIAL_FLOW, td1(false)), INITIAL_FLOW)
  assert.equal(nextFlow(INITIAL_FLOW, { type: 'choose', doc: 'licence' }), INITIAL_FLOW)
  assert.equal(nextFlow(back, { type: 'unknown' }), back)
})
