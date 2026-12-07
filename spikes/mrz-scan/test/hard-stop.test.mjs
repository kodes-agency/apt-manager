import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withHardStop } from '../src/hard-stop.js'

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
