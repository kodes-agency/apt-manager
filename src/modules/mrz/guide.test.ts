import { describe, expect, test } from 'vitest'
import {
  GUIDE_LIMITS,
  bandGeometry,
  frameStats,
  guideToVideo,
  isReadable,
  mrzHint,
} from './guide'
import type { BandGeometry, LocatedBand } from './guide'

/** RGBA image of `count` pixels, the first `bright` of them pure white, the rest grey `level`. */
function image(
  count: number,
  level: number,
  bright = 0,
): { data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(count * 4)
  for (let i = 0; i < count; i += 1) {
    const value = i < bright ? 255 : level
    data.set([value, value, value, 255], i * 4)
  }
  return { data }
}

const band = (overrides: Partial<LocatedBand> = {}): LocatedBand => ({
  cx: 500,
  cy: 500,
  angle: 0,
  length: 800,
  height: 120,
  charHeight: 30,
  ...overrides,
})
const FRAME = Object.freeze({ width: 1000, height: 700 })
const lit = Object.freeze({ brightness: 150, glare: 0 })
const geometry = (overrides: Partial<BandGeometry>): BandGeometry => ({
  fill: 0.8,
  tiltDeg: 0,
  clipped: false,
  ...overrides,
})

describe('frameStats', () => {
  test('gives the mean brightness and the share of blown-out pixels', () => {
    expect(frameStats(image(100, 30))).toEqual({ brightness: 30, glare: 0 })
    const stats = frameStats(image(100, 100, 10))
    expect(stats.glare).toBe(0.1)
    expect(stats.brightness).toBeCloseTo((10 * 255 + 90 * 100) / 100, 9)
  })
  test('an empty image is black without glare', () => {
    expect(frameStats({ data: new Uint8ClampedArray(0) })).toEqual({
      brightness: 0,
      glare: 0,
    })
  })
})

describe('bandGeometry', () => {
  test('measures how much of the frame width the code lines fill, their tilt and whether they are cut off', () => {
    expect(bandGeometry(band(), FRAME)).toEqual({
      fill: 0.8,
      tiltDeg: 0,
      clipped: false,
    })
    expect(bandGeometry(band({ cx: 200 }), FRAME).clipped).toBe(true)
    expect(bandGeometry(band({ cy: 690 }), FRAME).clipped).toBe(true)
    expect(
      bandGeometry(band({ angle: (20 * Math.PI) / 180 }), FRAME).tiltDeg,
    ).toBeCloseTo(20, 9)
    // A band read upside down or sideways is levelled before reading: tilt is measured from the nearest axis.
    expect(
      Math.abs(bandGeometry(band({ angle: Math.PI - 0.05 }), FRAME).tiltDeg),
    ).toBeLessThan(3)
  })
})

describe('isReadable', () => {
  test('needs code lines that are not cut off and big enough to read', () => {
    expect(isReadable(geometry({}))).toBe(true)
    expect(
      isReadable(geometry({ fill: GUIDE_LIMITS.minReadFill - 0.01 })),
    ).toBe(false)
    expect(isReadable(geometry({ clipped: true }))).toBe(false)
    expect(isReadable(null)).toBe(false)
  })
})

describe('mrzHint', () => {
  test('asks for light or less glare before anything else when no code lines are found', () => {
    expect(
      mrzHint({ brightness: 30, glare: 0, band: null, failedReads: 0 }),
    ).toBe('dark')
    expect(
      mrzHint({ brightness: 150, glare: 0.2, band: null, failedReads: 0 }),
    ).toBe('glare')
    expect(mrzHint({ ...lit, band: null, failedReads: 0 })).toBe('find')
  })
  test('steers the distance and angle, then reads', () => {
    expect(
      mrzHint({ ...lit, band: geometry({ fill: 0.3 }), failedReads: 0 }),
    ).toBe('closer')
    expect(
      mrzHint({
        ...lit,
        band: geometry({ fill: 0.9, clipped: true }),
        failedReads: 0,
      }),
    ).toBe('further')
    expect(
      mrzHint({ ...lit, band: geometry({ tiltDeg: 20 }), failedReads: 0 }),
    ).toBe('straighten')
    expect(
      mrzHint({ ...lit, band: geometry({ tiltDeg: 3 }), failedReads: 0 }),
    ).toBe('read')
  })
  test('ignores a band that is both cut off and steeply tilted: diagonal edges, not code lines being aimed', () => {
    expect(
      mrzHint({
        ...lit,
        band: geometry({ fill: 1, tiltDeg: -29, clipped: true }),
        failedReads: 0,
      }),
    ).toBe('find')
    expect(
      mrzHint({
        brightness: 30,
        glare: 0,
        band: geometry({ fill: 1, tiltDeg: 29, clipped: true }),
        failedReads: 0,
      }),
    ).toBe('dark')
    expect(
      mrzHint({
        ...lit,
        band: geometry({ fill: 1, tiltDeg: 8, clipped: true }),
        failedReads: 0,
      }),
    ).toBe('further')
    expect(
      mrzHint({ ...lit, band: geometry({ tiltDeg: 29 }), failedReads: 0 }),
    ).toBe('straighten')
  })
  test('turns repeated failed reads into a hint: glare when there is some, otherwise hold steady', () => {
    expect(
      mrzHint({
        ...lit,
        band: geometry({}),
        failedReads: GUIDE_LIMITS.failedReadsHint - 1,
      }),
    ).toBe('read')
    expect(
      mrzHint({
        ...lit,
        band: geometry({}),
        failedReads: GUIDE_LIMITS.failedReadsHint,
      }),
    ).toBe('steady')
    expect(
      mrzHint({
        brightness: 150,
        glare: GUIDE_LIMITS.softGlare,
        band: geometry({}),
        failedReads: 5,
      }),
    ).toBe('glare')
  })
})

describe('guideToVideo', () => {
  const viewport = { width: 390, height: 844 }
  const video = { width: 1080, height: 1920 }
  test('maps the on-screen guide into video pixels for an object-fit: cover video, with a margin', () => {
    // A portrait 1080x1920 video shown in a 390x844 viewport: scaled by 844/1920, 22.86 px cut off left and right.
    const scale = 844 / 1920
    const offsetX = (390 - 1080 * scale) / 2
    const guide = { left: 39, top: 300, width: 312, height: 197 }
    const rect = guideToVideo(guide, viewport, video, 0)
    expect(Math.abs(rect.x - (39 - offsetX) / scale)).toBeLessThan(1)
    expect(Math.abs(rect.y - 300 / scale)).toBeLessThan(1)
    expect(Math.abs(rect.width - 312 / scale)).toBeLessThan(1)
    expect(Math.abs(rect.height - 197 / scale)).toBeLessThan(1)
    const padded = guideToVideo(guide, viewport, video, 0.1)
    expect(padded.width).toBeGreaterThan(rect.width)
    expect(padded.x).toBeLessThan(rect.x)
  })
  test('keeps the region inside the video, in whole pixels', () => {
    const rect = guideToVideo(
      { left: 0, top: 0, width: 390, height: 844 },
      viewport,
      video,
      0.2,
    )
    expect(
      rect.x >= 0 &&
        rect.y >= 0 &&
        rect.x + rect.width <= 1080 &&
        rect.y + rect.height <= 1920,
    ).toBe(true)
    expect(Number.isInteger(rect.x) && Number.isInteger(rect.width)).toBe(true)
  })
})

test('two long rows need more space in the preview and on retake', () => {
  const page = {
    brightness: 150,
    glare: 0,
    band: geometry({ fill: 0.73 }),
    lineCount: 2,
    failedReads: 0,
  }
  expect(mrzHint(page)).toBe('pageCloser')
  expect(mrzHint({ ...page, failedReads: GUIDE_LIMITS.failedReadsHint })).toBe(
    'pageCloser',
  )
  expect(mrzHint({ ...page, lineCount: 3 })).toBe('read')
  expect(mrzHint({ ...page, band: geometry({ fill: 0.83 }) })).toBe('read')
  expect(
    mrzHint({ ...page, band: geometry({ fill: 0.73, clipped: true }) }),
  ).toBe('further')
})
