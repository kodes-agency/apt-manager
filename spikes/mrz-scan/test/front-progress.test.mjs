import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FRONT_LIMITS, combineIssue, frontComplete } from '../src/front-progress.js'

const issue = (date, status) => Object.freeze({ date, status, warnings: [] })

test('front limits: three extra frames for a date of issue, skip offered after 12 s, a passport page read for 15 s', () => {
  assert.deepEqual(FRONT_LIMITS, { extraIssueFrames: 3, skipAfterMs: 12000, pageNamesMs: 15000 })
  assert.ok(Object.isFrozen(FRONT_LIMITS))
})

test('frontComplete: Cyrillic names finish the front as soon as they are verified', () => {
  const base = { script: 'cyrillic', issueNeeded: true, frontIssue: 'none', framesSinceNames: 0 }
  assert.equal(frontComplete({ ...base, nameStatus: 'partial' }), false)
  assert.equal(frontComplete({ ...base, nameStatus: 'verified' }), true)
})

test('frontComplete: a Latin front also looks for the date of issue for a few frames when the back did not verify it', () => {
  const base = { script: 'latin', nameStatus: 'verified', frontIssue: 'none', framesSinceNames: 0 }
  assert.equal(frontComplete({ ...base, issueNeeded: false }), true)
  assert.equal(frontComplete({ ...base, issueNeeded: true }), false)
  assert.equal(frontComplete({ ...base, issueNeeded: true, frontIssue: 'verified' }), true)
  assert.equal(frontComplete({ ...base, issueNeeded: true, framesSinceNames: FRONT_LIMITS.extraIssueFrames }), true)
  assert.equal(frontComplete({ ...base, nameStatus: 'none', issueNeeded: false }), false)
})

test('combineIssue prefers a verified date, the back first, then any date found, back first', () => {
  const back = (date, outcome) => ({ issue: issue(date, outcome === 'timeout' ? 'none' : outcome), outcome })
  assert.deepEqual(combineIssue(back('17.06.2024', 'verified'), issue('01.01.2020', 'verified')), {
    date: '17.06.2024', status: 'verified', warnings: [], source: 'back',
  })
  assert.equal(combineIssue(back('17.06.2024', 'unverified'), issue('18.06.2024', 'verified')).source, 'front')
  assert.equal(combineIssue(back('17.06.2024', 'unverified'), issue('18.06.2024', 'unverified')).date, '17.06.2024')
  assert.equal(combineIssue(back('', 'none'), issue('18.06.2024', 'unverified')).source, 'front')
  assert.deepEqual(combineIssue(back('', 'timeout'), issue('', 'none')), { date: '', status: 'timeout', warnings: [], source: 'none' })
  assert.deepEqual(combineIssue(null, null), { date: '', status: 'none', warnings: [], source: 'none' })
})
