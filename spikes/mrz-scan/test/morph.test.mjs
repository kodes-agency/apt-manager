import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clipRange,
  inkPlane,
  maxFilter,
  minFilter,
  blackhat,
  sobelXAbs,
  otsuThreshold,
  binarize,
  closeRows,
  labelComponents,
  transpose,
  flattenBackground,
  rotatePlane,
} from '../src/morph.js'

const plane = (width, height, fill) => ({ width, height, data: Float32Array.from({ length: width * height }, (_, i) => fill(i % width, Math.floor(i / width))) })
const mask = (rows) => ({ width: rows[0].length, height: rows.length, data: Uint8Array.from(rows.join('').split('').map(Number)) })
const rowsOf = (m) => Array.from({ length: m.height }, (_, y) => Array.from(m.data.slice(y * m.width, (y + 1) * m.width)).join(''))

test('inkPlane keeps black ink dark and turns coloured print pale', () => {
  const rgba = Uint8ClampedArray.from([20, 20, 20, 255, 230, 120, 140, 255, 60, 90, 220, 255])
  assert.deepEqual(Array.from(inkPlane(rgba, 3, 1).data), [20, 230, 220])
})

test('blackhat is zero on flat paper and on a plain light/dark edge, positive on a thin dark stroke', () => {
  const flat = blackhat(plane(20, 20, () => 200), 3, 3)
  assert.ok(flat.data.every((v) => v === 0))
  const edge = blackhat(plane(20, 20, (x) => (x < 10 ? 60 : 200)), 3, 3)
  assert.ok(edge.data.every((v) => v === 0))
  const stroke = blackhat(plane(20, 20, (x) => (x === 10 ? 40 : 200)), 3, 3)
  assert.equal(stroke.data[10 * 20 + 10], 160)
  assert.equal(stroke.data[10 * 20 + 2], 0)
})

test('sobelXAbs responds to vertical edges and ignores horizontal ones', () => {
  const vertical = sobelXAbs(plane(8, 8, (x) => (x < 4 ? 0 : 100)))
  const horizontal = sobelXAbs(plane(8, 8, (_, y) => (y < 4 ? 0 : 100)))
  assert.ok(vertical.data[4 * 8 + 4] > 0)
  assert.ok(horizontal.data.every((v) => v === 0))
})

test('otsuThreshold separates two clusters of values', () => {
  const t = otsuThreshold(plane(10, 10, (x) => (x < 7 ? 10 + (x % 3) : 200 + (x % 2))))
  assert.ok(t > 12 && t < 200, `threshold ${t}`)
  assert.deepEqual(Array.from(binarize({ width: 3, height: 1, data: Float32Array.from([5, 12, 199]) }, t).data), [0, 0, 1])
})

test('closeRows bridges gaps narrower than the window and keeps wider ones', () => {
  const closed = closeRows(mask(['1101000011']), 3)
  assert.deepEqual(rowsOf(closed), ['1111000011'])
})

test('labelComponents joins 8-connected pixels and separates the rest', () => {
  const { count, labels } = labelComponents(mask(['1100', '0010', '0000', '1001']))
  assert.equal(count, 3)
  assert.equal(labels[0], labels[6])
  assert.notEqual(labels[12], labels[15])
})

test('transpose swaps rows and columns', () => {
  const t = transpose(plane(3, 2, (x, y) => y * 3 + x))
  assert.equal(t.width, 2)
  assert.equal(t.height, 3)
  assert.deepEqual(Array.from(t.data), [0, 3, 1, 4, 2, 5])
})

test('flattenBackground removes a lighting gradient but keeps the print dark', () => {
  const lit = (x) => 100 + x * 5
  const flat = flattenBackground(plane(30, 9, (x, y) => (y === 4 && x % 6 === 0 ? lit(x) * 0.3 : lit(x))), 4)
  assert.ok(Math.abs(flat.data[1 * 30 + 10] - 255) < 1)
  assert.ok(Math.abs(flat.data[1 * 30 + 23] - 255) < 1)
  assert.ok(flat.data[4 * 30 + 12] < 100)
  assert.ok(flat.data[4 * 30 + 24] < 100)
})

test('rotatePlane turns a direction at the given angle horizontal and maps points back', () => {
  const diagonal = plane(41, 41, (x, y) => (x === y ? 1 : 0))
  const { plane: turned, toSource } = rotatePlane(diagonal, Math.PI / 4)
  const middleRow = Math.round(turned.height / 2)
  const lit = Array.from(turned.data.slice(middleRow * turned.width, (middleRow + 1) * turned.width)).filter(Boolean).length
  assert.ok(lit > 40, `only ${lit} pixels on the middle row`)
  const back = toSource(turned.width / 2, turned.height / 2)
  assert.ok(Math.abs(back.x - 20.5) < 1e-9 && Math.abs(back.y - 20.5) < 1e-9)
})

test('maxFilter and minFilter match a direct window search, edges included', () => {
  const noisy = plane(23, 17, (x, y) => (x * 7919 + y * 104729) % 97)
  const direct = (x, y, rx, ry, pick) => {
    const values = []
    for (let j = Math.max(0, y - ry); j <= Math.min(16, y + ry); j += 1) {
      for (let i = Math.max(0, x - rx); i <= Math.min(22, x + rx); i += 1) values.push(noisy.data[j * 23 + i])
    }
    return pick(...values)
  }
  const dilated = maxFilter(noisy, 4, 2)
  const eroded = minFilter(noisy, 3, 5)
  for (let y = 0; y < 17; y += 1) {
    for (let x = 0; x < 23; x += 1) {
      assert.equal(dilated.data[y * 23 + x], direct(x, y, 4, 2, Math.max))
      assert.equal(eroded.data[y * 23 + x], direct(x, y, 3, 5, Math.min))
    }
  }
})

// ---- clipRange: histogram replacement for sorting the whole plane (2026-11-22 review, M1) ----

/** The sort-based 2-98 % clip that clipRange replaces (the top index kept inside the array for clip 0). */
function sortedClip(data, clip) {
  const sorted = Float32Array.from(data).sort()
  const last = sorted.length - 1
  return { low: sorted[Math.min(last, Math.floor(sorted.length * clip))], high: sorted[Math.min(last, Math.floor(sorted.length * (1 - clip)))] }
}

function seeded(seed) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

test('clipRange gives exactly the values the sorted 2-98 % clip gave, so OCR crops are unchanged', () => {
  // Exact, not just close: a sub-grey-level change of the stretch can flip an MRZ character (seen on a synthetic card).
  const random = seeded(7)
  const planes = {
    uniform: Float32Array.from({ length: 50_000 }, () => random() * 255),
    'mostly paper': Float32Array.from({ length: 80_000 }, () => (random() < 0.9 ? 230 + random() * 25 : random() * 80)),
    'integer grey': Float32Array.from({ length: 30_000 }, () => Math.round(random() * 255)),
    flattened: Float32Array.from({ length: 40_000 }, () => Math.min(255, (255 * random() * 200) / Math.max(1, 150 + random() * 100))),
    'paper at 255': Float32Array.from({ length: 60_000 }, () => (random() < 0.97 ? 255 : random() * 255)),
    'negative and signed zeros': Float32Array.from({ length: 20_000 }, (_, i) => (i % 7 === 0 ? -0 : i % 5 === 0 ? 0 : (random() - 0.5) * 1e4)),
    tiny: Float32Array.from([12, 200, 37, 255, 0]),
    single: Float32Array.from([42.5]),
  }
  for (const [name, data] of Object.entries(planes)) {
    for (const clip of [0.02, 0, 0.25]) {
      const want = sortedClip(data, clip)
      const got = clipRange(data, clip)
      assert.ok(Object.is(got.low, want.low), `${name} clip ${clip} low ${got.low} vs ${want.low}`)
      assert.ok(Object.is(got.high, want.high), `${name} clip ${clip} high ${got.high} vs ${want.high}`)
    }
  }
})

test('clipRange handles a flat plane and an empty one, and leaves its input untouched', () => {
  assert.deepEqual(clipRange(new Float32Array(100).fill(128), 0.02), { low: 128, high: 128 })
  assert.deepEqual(clipRange(new Float32Array(0), 0.02), { low: 0, high: 0 })
  const data = Float32Array.from([5, 1, 4, 2, 3])
  clipRange(data, 0.2)
  assert.deepEqual([...data], [5, 1, 4, 2, 3])
})

test('clipRange takes a 2.4 M-pixel plane in linear time (well under the sort it replaces)', () => {
  const random = seeded(11)
  const data = Float32Array.from({ length: 2_400_000 }, () => random() * 255)
  const started = performance.now()
  clipRange(data, 0.02)
  const histogramMs = performance.now() - started
  const sortStarted = performance.now()
  sortedClip(data, 0.02)
  const sortMs = performance.now() - sortStarted
  assert.ok(histogramMs < sortMs / 3, `histogram ${histogramMs.toFixed(1)} ms vs sort ${sortMs.toFixed(1)} ms`)
})
