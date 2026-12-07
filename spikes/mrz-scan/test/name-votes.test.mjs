import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NAME_VOTES, addReading, nameDecision, sameDocument } from '../src/name-votes.js'

const reading = (lastName, firstName, documentNumber = 'AB1234567') =>
  Object.freeze({ format: 'TD1', documentNumber, fields: Object.freeze({ lastName, firstName, birthDate: '900115', expirationDate: '340520' }) })

const RIGHT = reading('PETROV', 'STOYAN HRISTOV')
const MISREAD = reading('PETROV', 'STOWAN HRISTOV')

test('one reading whose check digits passed waits for a second frame: no check digit covers the name', () => {
  assert.equal(nameDecision([RIGHT], 300), null)
})

test('two frames that read the same name are captured as agreed, with the latest reading', () => {
  const latest = reading('PETROV', 'STOYAN HRISTOV')
  assert.deepEqual(nameDecision([RIGHT, latest], 600), { reading: latest, agreed: true, frames: 2 })
  assert.equal(nameDecision([RIGHT, latest], 600).reading, latest)
})

test('a name misread in one frame is outvoted once two other frames agree', () => {
  assert.equal(nameDecision([MISREAD, RIGHT], 600), null)
  assert.deepEqual(nameDecision([MISREAD, RIGHT, RIGHT], 900), { reading: RIGHT, agreed: true, frames: 3 })
})

test('without agreement in maxReadings frames, the most-read name is taken (the latest on a tie), not agreed', () => {
  const others = [reading('PETROV', 'STOYAN HRISTOV'), reading('PETROV', 'STOWAN HRISTOV'), reading('PETRO', 'STOYAN HRISTOV'), reading('IPETROV', 'STOYAN HRISTOV')]
  assert.deepEqual(nameDecision(others, 1500), { reading: others[3], agreed: false, frames: NAME_VOTES.maxReadings })
  const strict = { ...NAME_VOTES, agreeing: 3 }
  const twoOfFour = [RIGHT, RIGHT, MISREAD, reading('PETRO', 'STOYAN HRISTOV')]
  assert.deepEqual(nameDecision(twoOfFour, 1500, strict), { reading: RIGHT, agreed: false, frames: 4 })
})

test('once maxMs has passed since the first reading, what was read is captured, not agreed', () => {
  assert.equal(nameDecision([RIGHT], NAME_VOTES.maxMs - 1), null)
  assert.deepEqual(nameDecision([RIGHT], NAME_VOTES.maxMs), { reading: RIGHT, agreed: false, frames: 1 })
  assert.equal(nameDecision([], NAME_VOTES.maxMs), null)
})

test('addReading keeps the readings of one document and starts again on another one', () => {
  const first = addReading([], RIGHT)
  assert.deepEqual(first, [RIGHT])
  assert.ok(Object.isFrozen(first))
  const two = addReading(first, MISREAD)
  assert.deepEqual(two, [RIGHT, MISREAD])
  assert.deepEqual(first, [RIGHT], 'the earlier list is not changed')
  const other = reading('PETROV', 'STOYAN HRISTOV', 'XY7654321')
  assert.deepEqual(addReading(two, other), [other])
})

test('sameDocument compares the fields a check digit covers, never the name', () => {
  assert.equal(sameDocument(RIGHT, MISREAD), true)
  assert.equal(sameDocument(RIGHT, reading('PETROV', 'STOYAN HRISTOV', 'XY7654321')), false)
  assert.equal(sameDocument(RIGHT, { ...RIGHT, fields: { ...RIGHT.fields, expirationDate: '340521' } }), false)
})

test('sameDocument also compares the codes the date of issue is worked out by, which no check digit covers', () => {
  const coded = (changes) => ({ ...RIGHT, fields: { ...RIGHT.fields, documentCode: 'ID', issuingState: 'BGR', nationality: 'BGR', ...changes } })
  assert.equal(sameDocument(coded({}), coded({})), true)
  assert.equal(sameDocument(coded({}), coded({ documentCode: 'IR' })), false)
  assert.equal(sameDocument(coded({}), coded({ issuingState: 'BGD' })), false)
  assert.equal(sameDocument(coded({}), coded({ nationality: 'BGD' })), false)
})
