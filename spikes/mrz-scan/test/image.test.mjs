import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_SOURCE_SIDE, fitSize } from '../src/image.js'

test('fitSize caps a 24 MP portrait phone photo at the source limit, keeping the aspect ratio', () => {
  assert.equal(MAX_SOURCE_SIDE, 4096)
  assert.deepEqual(fitSize(4284, 5712, MAX_SOURCE_SIDE), { width: 3072, height: 4096 })
  assert.deepEqual(fitSize(5712, 4284, MAX_SOURCE_SIDE), { width: 4096, height: 3072 })
})

test('fitSize leaves a 12 MP photo and anything smaller at full resolution', () => {
  assert.deepEqual(fitSize(3024, 4032, MAX_SOURCE_SIDE), { width: 3024, height: 4032 })
  assert.deepEqual(fitSize(4096, 4096, MAX_SOURCE_SIDE), { width: 4096, height: 4096 })
  assert.deepEqual(fitSize(640, 480, MAX_SOURCE_SIDE), { width: 640, height: 480 })
})

test('fitSize never returns a zero-sized side for extreme panoramas', () => {
  assert.deepEqual(fitSize(100000, 10, 1000), { width: 1000, height: 1 })
})
