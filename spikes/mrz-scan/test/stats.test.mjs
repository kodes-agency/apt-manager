import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitiseStats } from '../scripts/stats.mjs'

test('the live name-vote figures are kept as counts and a flag only', () => {
  const stats = sanitiseStats({ mode: 'live', live: { doc: 'id', names: 'verified', nameFrames: 3, nameAgreed: true, namesCorrected: 2 } })
  assert.equal(stats.mode, 'live')
  assert.equal(stats.live.doc, 'id')
  assert.equal(stats.live.names, 'verified')
  assert.equal(stats.live.nameFrames, 3)
  assert.equal(stats.live.nameAgreed, true)
  assert.equal(stats.live.namesCorrected, 2)
})

test('names, code lines and anything off the allowlist never reach the stats', () => {
  const stats = sanitiseStats({
    mode: 'live',
    names: { last: 'ПЕТРОВ' },
    lines: ['IDBGRAB12345670<<<<<<<<<<<<<<<'],
    live: { doc: 'id', nameLines: ['PETROV<<STOYAN<HRISTOV'], nameFrames: 'PETROV', nameAgreed: 'yes', namesCorrected: -1, names: 'ПЕТРОВ' },
  })
  assert.doesNotMatch(JSON.stringify(stats), /PETROV|ПЕТРОВ|IDBGR/)
  assert.ok(!('names' in stats) && !('lines' in stats) && !('nameLines' in stats.live))
  assert.equal(stats.live.nameFrames, null)
  assert.equal(stats.live.nameAgreed, false)
  assert.equal(stats.live.namesCorrected, null)
  assert.equal(stats.live.names, null)
})
