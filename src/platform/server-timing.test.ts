import { describe, expect, test } from 'vitest'
import { serverTimingValue } from './server-timing'

describe('serverTimingValue', () => {
  test('names the total and gives the duration with one decimal', () => {
    expect(serverTimingValue(12.34)).toBe('total;dur=12.3')
    expect(serverTimingValue(0.04)).toBe('total;dur=0.0')
  })

  test('never gives a negative or non-numeric duration', () => {
    expect(serverTimingValue(-5)).toBe('total;dur=0.0')
    expect(serverTimingValue(Number.NaN)).toBe('total;dur=0.0')
    expect(serverTimingValue(Number.POSITIVE_INFINITY)).toBe('total;dur=0.0')
  })
})
