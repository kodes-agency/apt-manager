import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SCAN_LIMITS, fewerInvalid, placementOf, runStages, withinBudget } from '../src/scan-loop.js'

const reading = (name, invalidFields = []) => ({ name, valid: invalidFields.length === 0, invalidFields })

/**
 * Fake OCR: each plan is { name, result, ms }. The fake clock advances by `ms` per pass; every built stage and
 * every pass is recorded so tests can see what the loop skipped.
 */
function harness() {
  const log = { built: [], ran: [] }
  let clock = 0
  const stage = (name, plans) => () => {
    log.built.push(name)
    return plans
  }
  const run = async (plan) => {
    log.ran.push(plan.name)
    clock += plan.ms ?? 100
    return { result: plan.result, attempt: { strategy: plan.name } }
  }
  return { log, stage, io: { run, now: () => clock } }
}

const miss = (name, ms) => ({ name, result: null, ms })

test('withinBudget allows passes until either the pass count or the time limit is reached', () => {
  const limits = { maxPasses: 3, maxMs: 1000 }
  assert.equal(withinBudget({ passes: 0, elapsedMs: 0 }, limits), true)
  assert.equal(withinBudget({ passes: 2, elapsedMs: 999 }, limits), true)
  assert.equal(withinBudget({ passes: 3, elapsedMs: 0 }, limits), false)
  assert.equal(withinBudget({ passes: 0, elapsedMs: 1000 }, limits), false)
})

test('default scan limits are 12 passes and 9 s, and cannot be changed at runtime', () => {
  assert.deepEqual(SCAN_LIMITS, { maxPasses: 12, maxMs: 9000 })
  assert.ok(Object.isFrozen(SCAN_LIMITS))
  assert.equal(withinBudget({ passes: 11, elapsedMs: 8999 }), true)
  assert.equal(withinBudget({ passes: 12, elapsedMs: 0 }), false)
})

test('fewerInvalid keeps the reading with fewer failed check digits and the earlier one on a tie', () => {
  const one = reading('one', ['birthDate'])
  const two = reading('two', ['birthDate', 'expirationDate'])
  const otherOne = reading('other one', ['documentNumber'])
  assert.equal(fewerInvalid(one, two), one)
  assert.equal(fewerInvalid(two, one), one)
  assert.equal(fewerInvalid(otherOne, one), one)
  assert.equal(fewerInvalid(null, one), one)
  assert.equal(fewerInvalid(one, null), one)
  assert.equal(fewerInvalid(null, null), null)
})

test('runStages stops at the first valid reading and never builds later stages', async () => {
  const { log, stage, io } = harness()
  const valid = reading('valid')
  const result = await runStages(
    [
      stage('located', [miss('band 1'), { name: 'band 2', result: valid }, miss('band 3')]),
      stage('fine', [miss('small band 1')]),
    ],
    io,
  )
  assert.equal(result.best, valid)
  assert.deepEqual(result.attempts, [{ strategy: 'band 1' }, { strategy: 'band 2' }])
  assert.deepEqual(log.built, ['located'])
})

test('runStages returns the reading with the fewest failed check digits when none is valid', async () => {
  const { stage, io } = harness()
  const close = reading('close', ['birthDate'])
  const result = await runStages(
    [
      stage('located', [{ name: 'band 1', result: reading('far', ['birthDate', 'sex']) }, { name: 'band 2', result: close }]),
      stage('fallback', [miss('full photo'), { name: 'bottom', result: reading('tie', ['sex']) }]),
    ],
    io,
  )
  assert.equal(result.best, close)
  assert.equal(result.attempts.length, 4)
})

test('runStages starts no pass beyond the pass limit, across stages', async () => {
  const { log, stage, io } = harness()
  const plans = (prefix) => Array.from({ length: 4 }, (_, i) => miss(`${prefix} ${i + 1}`))
  const result = await runStages([stage('a', plans('a')), stage('b', plans('b')), stage('c', plans('c'))], {
    ...io,
    limits: { maxPasses: 6, maxMs: 1e9 },
  })
  assert.equal(result.best, null)
  assert.deepEqual(log.ran, ['a 1', 'a 2', 'a 3', 'a 4', 'b 1', 'b 2'])
  assert.deepEqual(log.built, ['a', 'b'])
})

test('runStages starts no pass and builds no stage once the time limit has passed', async () => {
  const { log, stage, io } = harness()
  const result = await runStages(
    [stage('slow', [miss('slow 1', 600), miss('slow 2', 600), miss('slow 3', 600)]), stage('never', [miss('never 1')])],
    { ...io, limits: { maxPasses: 100, maxMs: 1000 } },
  )
  assert.deepEqual(log.ran, ['slow 1', 'slow 2'])
  assert.deepEqual(log.built, ['slow'])
  assert.equal(result.attempts.length, 2)
})

test('runStages skips empty stages and returns nothing read when no stage has plans', async () => {
  const { log, stage, io } = harness()
  const result = await runStages([stage('none found', []), stage('still none', [])], io)
  assert.deepEqual(result, { best: null, attempts: [] })
  assert.deepEqual(log.built, ['none found', 'still none'])
})

test('placementOf keeps the placement of a reading that came from a located band', () => {
  const band = { name: 'band 1' }
  assert.equal(placementOf({ format: 'TD1', valid: true, placement: band }, []), band)
})

test('placementOf borrows the first check-digit-valid located band of the same format for a fixed-band reading', () => {
  const first = { name: 'band 1' }
  const readings = [
    { format: 'TD3', valid: true, placement: { name: 'other' } },
    { format: 'TD1', valid: false, placement: { name: 'failed band' } },
    { format: 'TD1', valid: true, placement: first },
    { format: 'TD1', valid: true, placement: { name: 'band 2' } },
    { format: 'TD1', valid: true, placement: null },
  ]
  assert.equal(placementOf({ format: 'TD1', valid: true, placement: null }, readings), first)
})

test('placementOf never borrows the band of a located reading whose check digits failed', () => {
  const readings = [{ format: 'TD1', valid: false, placement: { name: 'band 1' } }]
  assert.equal(placementOf({ format: 'TD1', valid: true, placement: null }, readings), null)
})

test('placementOf returns null when no located band read as an MRZ, or there is no reading', () => {
  assert.equal(placementOf({ format: 'TD1', valid: true, placement: null }, [{ format: 'TD3', valid: true, placement: { name: 'x' } }]), null)
  assert.equal(placementOf(null, []), null)
})

test('shownLines keeps only the code lines of a reading that passed its check digits', async () => {
  const { shownLines } = await import('../src/scan-loop.js')
  const lines = ['I<BGR6438123452<<<<<<<<<<<<<<<', '9508010F3406176BGR9508010001<4', 'IVANOVA<<MARIA<<<<<<<<<<<<<<<<']
  assert.deepEqual(shownLines({ valid: true, lines }), lines)
})

test('shownLines never shows what a failed or unparsed read saw: it can be the printed address', async () => {
  const { shownLines } = await import('../src/scan-loop.js')
  // syn11 (held-out): the band OCR read the address line above the code lines
  assert.deepEqual(shownLines({ valid: false, lines: ['NOWHERETON<STR<12<<<<<<<<<<<<<', 'X', 'Y'] }), [])
  assert.deepEqual(shownLines(null), [])
})
