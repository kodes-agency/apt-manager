import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitiseStats } from '../scripts/stats.mjs'

test('the live name-vote figures are kept as counts and a flag only', () => {
  const stats = sanitiseStats({ mode: 'live', live: { doc: 'id', backMs: 3400, backFrames: 12, manual: false, nameFrames: 3, nameAgreed: true } })
  assert.equal(stats.mode, 'live')
  assert.deepEqual(stats.live, { doc: 'id', camera: { width: null, height: null }, backMs: 3400, backFrames: 12, manual: false, nameFrames: 3, nameAgreed: true })
})

test('the date of issue is kept as how it was worked out, never as a date', () => {
  for (const status of ['notRequired', 'skipped', 'deduced', 'ambiguous', 'unknown']) {
    assert.deepEqual(sanitiseStats({ issueDate: { status } }).issueDate, { status })
  }
  const stats = sanitiseStats({ issueDate: { status: '17.06.2024', date: '17.06.2024', ms: 5 } })
  assert.deepEqual(stats.issueDate, { status: null })
  assert.doesNotMatch(JSON.stringify(stats), /2024/)
})

test('the front-scan figures of the old flow are no longer kept', () => {
  const stats = sanitiseStats({ mode: 'live', live: { doc: 'id', frontMs: 9000, frontFrames: 7, names: 'verified', issueSource: 'front', namesCorrected: 2 } })
  for (const field of ['frontMs', 'frontFrames', 'names', 'issueSource', 'namesCorrected']) assert.ok(!(field in stats.live), field)
})

test('names, code lines and anything off the allowlist never reach the stats', () => {
  const stats = sanitiseStats({
    mode: 'live',
    names: { last: 'ПЕТРОВ' },
    lines: ['IDBGRAB12345670<<<<<<<<<<<<<<<'],
    live: { doc: 'id', nameLines: ['PETROV<<STOYAN<HRISTOV'], nameFrames: 'PETROV', nameAgreed: 'yes' },
  })
  assert.doesNotMatch(JSON.stringify(stats), /PETROV|ПЕТРОВ|IDBGR/)
  assert.ok(!('names' in stats) && !('lines' in stats) && !('nameLines' in stats.live))
  assert.equal(stats.live.nameFrames, null)
  assert.equal(stats.live.nameAgreed, false)
})
