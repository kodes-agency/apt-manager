import { describe, expect, test } from 'vitest'
import { fitSize, sharpenInk } from './image'

describe('fitSize', () => {
  test('caps a large portrait frame on its long side, keeping the aspect ratio', () => {
    expect(fitSize(4284, 5712, 4096)).toEqual({ width: 3072, height: 4096 })
    expect(fitSize(5712, 4284, 4096)).toEqual({ width: 4096, height: 3072 })
  })

  test('never enlarges a frame that already fits', () => {
    expect(fitSize(3024, 4032, 4096)).toEqual({ width: 3024, height: 4032 })
    expect(fitSize(640, 480, 1000)).toEqual({ width: 640, height: 480 })
  })

  test('never returns a zero-sized side for an extreme panorama', () => {
    expect(fitSize(100000, 10, 1000)).toEqual({ width: 1000, height: 1 })
  })
})

test('sharpening boosts faint strokes without changing alpha or the border', () => {
  const data = new Uint8ClampedArray(3 * 3 * 4).fill(180)
  data.set([140, 140, 140, 255], 16)
  const before = data.slice()
  sharpenInk({ data, width: 3, height: 3 }, 1)
  expect([...data.slice(16, 20)]).toEqual([0, 0, 0, 255])
  expect(data.slice(0, 16)).toEqual(before.slice(0, 16))
  expect(data.slice(20)).toEqual(before.slice(20))
})
