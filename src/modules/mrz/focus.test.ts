import { expect, test } from 'vitest'
import { focusOf, strokeSharpness } from './focus'

test('sharp strokes score above soft strokes and blank paper', () => {
  const width = 100
  const height = 60
  const score = (grey: (x: number) => number) => {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < data.length; i += 4) data[i] = grey((i / 4) % width)
    return strokeSharpness({ width, height, data }, 36)
  }
  expect(score(() => 255)).toBe(0)
  expect(score((x) => (x % 20 < 11 ? 255 : 0))).toBeGreaterThan(
    score((x) => 127 + 127 * Math.sin((x * Math.PI) / 10)),
  )
})

test('tiny soft passport text requires refocusing', () => {
  expect(focusOf(0.015, 10, 2)).toEqual({ soft: true, needsFocus: true })
  expect(focusOf(0.015, 10, 3)).toEqual({ soft: true, needsFocus: false })
  expect(focusOf(0.01, 18, 3).needsFocus).toBe(true)
  expect(focusOf(0.03, 10, 2)).toEqual({ soft: false, needsFocus: false })
})
