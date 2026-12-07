import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ISSUE_LIMITS, readIssuePasses, withHardStop } from '../src/issue-loop.js'

const date = (day, month, year) => Object.freeze({ day, month, year, yearDigits: 4 })
const CONTEXT = Object.freeze({ birthDate: '1985-08-01', expiryDate: '2015-03-20', today: '2026-11-22' })
const BIRTH = date(1, 8, 1985)
const ISSUE = date(20, 3, 2010)
const OTHER = date(7, 8, 1988)

/** Fake OCR: each pass is { name, found, ms }; the fake clock advances by `ms` per pass. */
function harness() {
  const ran = []
  let clock = 0
  const run = async (pass) => {
    ran.push(pass.name)
    clock += pass.ms ?? 300
    return pass.found
  }
  return { ran, io: { run, now: () => clock, context: CONTEXT } }
}

test('default issue limits: model load timed apart (15 s), then five passes, no new pass after 4 s, hard stop at 6 s', () => {
  assert.deepEqual(ISSUE_LIMITS, { modelReadyMs: 15000, maxPasses: 5, startWithinMs: 4000, hardStopMs: 6000 })
  assert.ok(Object.isFrozen(ISSUE_LIMITS))
})

test('readIssuePasses stops at the second pass that reads the same fitting date (agreement)', async () => {
  const { ran, io } = harness()
  const passes = [{ name: 'a', found: [BIRTH, ISSUE] }, { name: 'b', found: [ISSUE] }, { name: 'c', found: [] }]
  const { issue, passes: count } = await readIssuePasses(passes, io)
  assert.deepEqual(ran, ['a', 'b'])
  assert.equal(count, 2)
  assert.equal(issue.status, 'verified')
  assert.equal(issue.date, '20.03.2010')
})

test('readIssuePasses keeps running passes after a single read of a fitting date until another pass agrees', async () => {
  const { ran, io } = harness()
  const passes = [{ name: 'a', found: [ISSUE] }, { name: 'b', found: [OTHER] }, { name: 'c', found: [ISSUE] }, { name: 'd', found: [] }]
  const { issue, passes: count } = await readIssuePasses(passes, io)
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(count, 3)
  assert.equal(issue.status, 'verified')
})

test('readIssuePasses leaves a fitting date read by one pass only unverified when the passes run out', async () => {
  const { ran, io } = harness()
  const passes = [{ name: 'a', found: [] }, { name: 'b', found: [ISSUE] }, { name: 'c', found: [BIRTH] }]
  const { issue, passes: count } = await readIssuePasses(passes, io)
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(count, 3)
  assert.equal(issue.status, 'unverified')
  assert.equal(issue.date, '20.03.2010')
})

test('readIssuePasses does not count one pass reading the date twice as agreement', async () => {
  const { io } = harness()
  const { issue } = await readIssuePasses([{ name: 'a', found: [ISSUE, ISSUE] }, { name: 'b', found: [] }], io)
  assert.equal(issue.status, 'unverified')
})

test('readIssuePasses counts passes over the same crop as one read: a repeat of the same pixels is no agreement', async () => {
  const { ran, io } = harness()
  // the review's pass 3 (26, sparse text) and pass 5 (26, auto) crop the same pixels
  const passes = [{ name: 'a', crop: 26, found: [ISSUE] }, { name: 'b', crop: 26, found: [ISSUE] }, { name: 'c', crop: 40, found: [] }]
  const { issue, passes: count } = await readIssuePasses(passes, { ...io, cropOf: (pass) => pass.crop })
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(count, 3)
  assert.equal(issue.status, 'unverified')
  assert.equal(issue.date, '20.03.2010')
})

test('readIssuePasses verifies when a pass over another crop agrees with a same-crop pair', async () => {
  const { ran, io } = harness()
  const passes = [{ name: 'a', crop: 26, found: [ISSUE] }, { name: 'b', crop: 26, found: [] }, { name: 'c', crop: 40, found: [ISSUE] }]
  const { issue, passes: count } = await readIssuePasses(passes, { ...io, cropOf: (pass) => pass.crop })
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(count, 3)
  assert.equal(issue.status, 'verified')
})

test('readIssuePasses on a single crop (whole photo, page modes only) can offer a date but never verify it', async () => {
  const { ran, io } = harness()
  const passes = ['a', 'b', 'c'].map((name) => ({ name, found: [ISSUE] }))
  const { issue } = await readIssuePasses(passes, { ...io, cropOf: () => 'whole photo' })
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(issue.status, 'unverified')
  assert.equal(issue.date, '20.03.2010')
})

test('readIssuePasses does not take two page modes over one crop for two prints of the expiry day and month', async () => {
  const { io } = harness()
  // spec3-11 shape: the 26 crop read as the printed expiry 20.03.2015 in one mode and 20.03.2010 in the other
  const passport = { ...CONTEXT, expiryPrinted: true }
  const passes = [
    { name: 'a', crop: 26, found: [date(20, 3, 2015)] },
    { name: 'b', crop: 40, found: [ISSUE] },
    { name: 'c', crop: 26, found: [ISSUE] },
  ]
  const { issue } = await readIssuePasses(passes, { ...io, context: passport, cropOf: (pass) => pass.crop })
  assert.equal(issue.status, 'unverified')
})

test('readIssuePasses gives none when the only dates read do not fit the expiry date', async () => {
  const { ran, io } = harness()
  const passes = [{ name: 'a', found: [OTHER] }, { name: 'b', found: [BIRTH, OTHER] }, { name: 'c', found: [] }]
  const { issue, passes: count } = await readIssuePasses(passes, io)
  assert.deepEqual(ran, ['a', 'b', 'c'])
  assert.equal(count, 3)
  assert.equal(issue.status, 'none')
  assert.equal(issue.date, '')
})

test('readIssuePasses returns none when no pass finds a date', async () => {
  const { io } = harness()
  const { issue } = await readIssuePasses([{ name: 'a', found: [] }], io)
  assert.equal(issue.status, 'none')
})

test('readIssuePasses starts no pass once the start window is spent, counting from startedAt', async () => {
  const { ran, io } = harness()
  const passes = [{ name: 'a', found: [ISSUE], ms: 2500 }, { name: 'b', found: [], ms: 2500 }, { name: 'c', found: [ISSUE] }]
  const { issue } = await readIssuePasses(passes, io)
  assert.deepEqual(ran, ['a', 'b'])
  assert.equal(issue.status, 'unverified')
  const late = harness()
  await readIssuePasses([{ name: 'a', found: [ISSUE] }], { ...late.io, startedAt: -5000 })
  assert.deepEqual(late.ran, [])
})

test('readIssuePasses runs at most maxPasses passes', async () => {
  const { ran, io } = harness()
  const passes = ['a', 'b', 'c'].map((name) => ({ name, found: [] }))
  await readIssuePasses(passes, { ...io, limits: { maxPasses: 2, startWithinMs: 10_000, hardStopMs: 20_000 } })
  assert.deepEqual(ran, ['a', 'b'])
})

test('readIssuePasses passes OCR failures on to the caller', async () => {
  const run = async () => {
    throw new Error('model failed to load')
  }
  await assert.rejects(readIssuePasses([{ name: 'a' }], { run, now: () => 0, context: CONTEXT }), /model failed/)
})

test('withHardStop resolves with the task result when it finishes in time', async () => {
  assert.equal(await withHardStop(Promise.resolve('read'), 50, 'late'), 'read')
})

test('withHardStop resolves with the fallback when the task is too slow', async () => {
  const slow = new Promise((resolve) => setTimeout(() => resolve('read'), 200))
  assert.equal(await withHardStop(slow, 20, 'late'), 'late')
})

test('withHardStop resolves with the fallback when the task fails', async () => {
  assert.equal(await withHardStop(Promise.reject(new Error('boom')), 50, 'failed'), 'failed')
})
