import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GUIDE_LIMITS, bandGeometry, frameStats, guideToVideo, isReadable, mrzHint, surfaceHint } from '../src/guide.js'

/** RGBA image of `count` pixels, the first `bright` of them pure white, the rest grey `level`. */
function image(count, level, bright = 0) {
  const data = new Uint8ClampedArray(count * 4)
  for (let i = 0; i < count; i += 1) {
    const value = i < bright ? 255 : level
    data.set([value, value, value, 255], i * 4)
  }
  return { data, width: count, height: 1 }
}

const band = (overrides) => ({ cx: 500, cy: 500, angle: 0, length: 800, height: 120, charHeight: 30, ...overrides })
const FRAME = Object.freeze({ width: 1000, height: 700 })
const lit = Object.freeze({ brightness: 150, glare: 0 })

test('frameStats gives the mean brightness and the share of blown-out pixels', () => {
  assert.deepEqual(frameStats(image(100, 30)), { brightness: 30, glare: 0 })
  const stats = frameStats(image(100, 100, 10))
  assert.equal(stats.glare, 0.1)
  assert.ok(Math.abs(stats.brightness - (10 * 255 + 90 * 100) / 100) < 1e-9)
})

test('bandGeometry measures how much of the frame width the code lines fill, their tilt and whether they are cut off', () => {
  assert.deepEqual(bandGeometry(band(), FRAME), { fill: 0.8, tiltDeg: 0, clipped: false })
  assert.equal(bandGeometry(band({ cx: 200 }), FRAME).clipped, true)
  assert.equal(bandGeometry(band({ cy: 690 }), FRAME).clipped, true)
  const tilted = bandGeometry(band({ angle: (20 * Math.PI) / 180 }), FRAME)
  assert.ok(Math.abs(tilted.tiltDeg - 20) < 1e-9)
  // A band read upside down or sideways is levelled before reading: tilt is measured from the nearest axis.
  assert.ok(Math.abs(bandGeometry(band({ angle: Math.PI - 0.05 }), FRAME).tiltDeg) < 3)
})

test('isReadable needs code lines that are not cut off and big enough to read', () => {
  assert.equal(isReadable({ fill: 0.8, tiltDeg: 0, clipped: false }), true)
  assert.equal(isReadable({ fill: GUIDE_LIMITS.minReadFill - 0.01, tiltDeg: 0, clipped: false }), false)
  assert.equal(isReadable({ fill: 0.8, tiltDeg: 0, clipped: true }), false)
  assert.equal(isReadable(null), false)
})

test('mrzHint asks for light or less glare before anything else when no code lines are found', () => {
  assert.equal(mrzHint({ brightness: 30, glare: 0, band: null, failedReads: 0 }), 'dark')
  assert.equal(mrzHint({ brightness: 150, glare: 0.2, band: null, failedReads: 0 }), 'glare')
  assert.equal(mrzHint({ ...lit, band: null, failedReads: 0 }), 'find')
})

test('mrzHint steers the distance and angle, then reads', () => {
  assert.equal(mrzHint({ ...lit, band: { fill: 0.3, tiltDeg: 0, clipped: false }, failedReads: 0 }), 'closer')
  assert.equal(mrzHint({ ...lit, band: { fill: 0.9, tiltDeg: 0, clipped: true }, failedReads: 0 }), 'further')
  assert.equal(mrzHint({ ...lit, band: { fill: 0.8, tiltDeg: 20, clipped: false }, failedReads: 0 }), 'straighten')
  assert.equal(mrzHint({ ...lit, band: { fill: 0.8, tiltDeg: 3, clipped: false }, failedReads: 0 }), 'read')
})

test('mrzHint ignores a band that is both cut off and steeply tilted: diagonal edges, not code lines being aimed', () => {
  assert.equal(mrzHint({ ...lit, band: { fill: 1, tiltDeg: -29, clipped: true }, failedReads: 0 }), 'find')
  assert.equal(mrzHint({ brightness: 30, glare: 0, band: { fill: 1, tiltDeg: 29, clipped: true }, failedReads: 0 }), 'dark')
  assert.equal(mrzHint({ ...lit, band: { fill: 1, tiltDeg: 8, clipped: true }, failedReads: 0 }), 'further')
  assert.equal(mrzHint({ ...lit, band: { fill: 0.8, tiltDeg: 29, clipped: false }, failedReads: 0 }), 'straighten')
})

test('mrzHint turns repeated failed reads into a hint: glare when there is some, otherwise hold steady', () => {
  const geometry = { fill: 0.8, tiltDeg: 0, clipped: false }
  assert.equal(mrzHint({ ...lit, band: geometry, failedReads: GUIDE_LIMITS.failedReadsHint - 1 }), 'read')
  assert.equal(mrzHint({ ...lit, band: geometry, failedReads: GUIDE_LIMITS.failedReadsHint }), 'steady')
  assert.equal(mrzHint({ brightness: 150, glare: GUIDE_LIMITS.softGlare, band: geometry, failedReads: 5 }), 'glare')
})

test('surfaceHint covers the front of a card, which has no code lines to measure', () => {
  assert.equal(surfaceHint({ brightness: 30, glare: 0, failedReads: 0 }), 'dark')
  assert.equal(surfaceHint({ brightness: 150, glare: 0.2, failedReads: 0 }), 'glare')
  assert.equal(surfaceHint({ ...lit, failedReads: 0 }), 'read')
  assert.equal(surfaceHint({ ...lit, failedReads: GUIDE_LIMITS.failedReadsHint }), 'steady')
})

test('guideToVideo maps the on-screen guide into video pixels for an object-fit: cover video, with a margin', () => {
  // A portrait 1080x1920 video shown in a 390x844 viewport: scaled by 844/1920, 22.86 px cut off left and right.
  const scale = 844 / 1920
  const offsetX = (390 - 1080 * scale) / 2
  const guide = { left: 39, top: 300, width: 312, height: 197 }
  const rect = guideToVideo(guide, { width: 390, height: 844 }, { width: 1080, height: 1920 }, 0)
  assert.ok(Math.abs(rect.x - (39 - offsetX) / scale) < 1)
  assert.ok(Math.abs(rect.y - 300 / scale) < 1)
  assert.ok(Math.abs(rect.width - 312 / scale) < 1)
  assert.ok(Math.abs(rect.height - 197 / scale) < 1)
  const padded = guideToVideo(guide, { width: 390, height: 844 }, { width: 1080, height: 1920 }, 0.1)
  assert.ok(padded.width > rect.width && padded.x < rect.x)
})

test('guideToVideo keeps the region inside the video', () => {
  const rect = guideToVideo({ left: 0, top: 0, width: 390, height: 844 }, { width: 390, height: 844 }, { width: 1080, height: 1920 }, 0.2)
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 1080 && rect.y + rect.height <= 1920)
  assert.ok(Number.isInteger(rect.x) && Number.isInteger(rect.width))
})
