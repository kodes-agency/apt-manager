import { expect, test } from 'vitest'
import { restorationKernel, restoreStrokes } from './restore'

const kernel = restorationKernel(1.2, 0.01)
const width = 61
const height = 47

test('restoration preserves flat paper and leaves the original pixels untouched', () => {
  const data = new Float32Array(width * height).fill(154)
  const result = restoreStrokes({ data, width, height }, kernel)
  expect(result.data).not.toBe(data)
  expect([...result.data].every((v) => Math.abs(v - 154) < 0.001)).toBe(true)
})

test('restoration increases contrast at a blurred stroke in both directions', () => {
  for (const vertical of [true, false]) {
    const data = Float32Array.from({ length: width * height }, (_, i) => {
      const offset = (vertical ? i % width : Math.floor(i / width)) - 22
      return 220 - 80 * Math.exp((-0.5 * offset * offset) / 2)
    })
    const restored = restoreStrokes({ width, height, data }, kernel)
    const center = 22 * width + 22
    const step = vertical ? 1 : width
    expect(restored.data[center]).toBeLessThan(data[center])
    expect(restored.data[center + step]).toBeCloseTo(
      restored.data[center - step],
    )
    expect(restored.data[0]).toBe(data[0])
  }
})

test('the faint-print filter bounds the paper lift per axis', () => {
  const weights = restorationKernel(1.45, 0.005, true)
  const gain = 2 * weights.reduce((sum, value) => sum + value, 0) - weights[0]
  expect(gain).toBeGreaterThan(1)
  expect(gain).toBeLessThanOrEqual(1.12)
})
