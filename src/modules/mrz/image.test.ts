import { describe, expect, test } from 'vitest'
import { fitSize } from './image'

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
