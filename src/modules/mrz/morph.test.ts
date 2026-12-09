import { describe, expect, test } from 'vitest'
import {
  binarize,
  blackhat,
  clipRange,
  closeRows,
  flattenBackground,
  inkPlane,
  labelComponents,
  maxFilter,
  minFilter,
  otsuThreshold,
  rotatePlane,
  sobelXAbs,
  transpose,
} from './morph'
import type { Mask, Plane } from './morph'

const plane = (
  width: number,
  height: number,
  fill: (x: number, y: number) => number,
): Plane => ({
  width,
  height,
  data: Float32Array.from({ length: width * height }, (_, i) =>
    fill(i % width, Math.floor(i / width)),
  ),
})
const mask = (rows: readonly string[]): Mask => ({
  width: rows[0]?.length ?? 0,
  height: rows.length,
  data: Uint8Array.from(rows.join('').split('').map(Number)),
})
const rowsOf = (m: Mask): string[] =>
  Array.from({ length: m.height }, (_, y) =>
    Array.from(m.data.slice(y * m.width, (y + 1) * m.width)).join(''),
  )

describe('filters', () => {
  test('inkPlane keeps black ink dark and turns coloured print pale', () => {
    const rgba = Uint8ClampedArray.from([
      20, 20, 20, 255, 230, 120, 140, 255, 60, 90, 220, 255,
    ])
    expect(Array.from(inkPlane(rgba, 3, 1).data)).toEqual([20, 230, 220])
  })

  test('blackhat is zero on flat paper and on a plain light/dark edge, positive on a thin dark stroke', () => {
    const flat = blackhat(
      plane(20, 20, () => 200),
      3,
      3,
    )
    expect(flat.data.every((v) => v === 0)).toBe(true)
    const edge = blackhat(
      plane(20, 20, (x) => (x < 10 ? 60 : 200)),
      3,
      3,
    )
    expect(edge.data.every((v) => v === 0)).toBe(true)
    const stroke = blackhat(
      plane(20, 20, (x) => (x === 10 ? 40 : 200)),
      3,
      3,
    )
    expect(stroke.data[10 * 20 + 10]).toBe(160)
    expect(stroke.data[10 * 20 + 2]).toBe(0)
  })

  test('sobelXAbs responds to vertical edges and ignores horizontal ones', () => {
    const vertical = sobelXAbs(plane(8, 8, (x) => (x < 4 ? 0 : 100)))
    const horizontal = sobelXAbs(plane(8, 8, (_, y) => (y < 4 ? 0 : 100)))
    expect(vertical.data[4 * 8 + 4]).toBeGreaterThan(0)
    expect(horizontal.data.every((v) => v === 0)).toBe(true)
  })

  test('otsuThreshold separates two clusters of values', () => {
    const t = otsuThreshold(
      plane(10, 10, (x) => (x < 7 ? 10 + (x % 3) : 200 + (x % 2))),
    )
    expect(t).toBeGreaterThan(12)
    expect(t).toBeLessThan(200)
    const values = {
      width: 3,
      height: 1,
      data: Float32Array.from([5, 12, 199]),
    }
    expect(Array.from(binarize(values, t).data)).toEqual([0, 0, 1])
  })

  test('maxFilter and minFilter match a direct window search, edges included', () => {
    const noisy = plane(23, 17, (x, y) => (x * 7919 + y * 104729) % 97)
    const direct = (
      x: number,
      y: number,
      rx: number,
      ry: number,
      pick: (...values: number[]) => number,
    ): number => {
      const values: number[] = []
      for (let j = Math.max(0, y - ry); j <= Math.min(16, y + ry); j += 1) {
        for (let i = Math.max(0, x - rx); i <= Math.min(22, x + rx); i += 1)
          values.push(noisy.data[j * 23 + i] ?? NaN)
      }
      return pick(...values)
    }
    const dilated = maxFilter(noisy, 4, 2)
    const eroded = minFilter(noisy, 3, 5)
    for (let y = 0; y < 17; y += 1) {
      for (let x = 0; x < 23; x += 1) {
        expect(dilated.data[y * 23 + x]).toBe(direct(x, y, 4, 2, Math.max))
        expect(eroded.data[y * 23 + x]).toBe(direct(x, y, 3, 5, Math.min))
      }
    }
  })

  test('flattenBackground removes a lighting gradient but keeps the print dark', () => {
    const lit = (x: number): number => 100 + x * 5
    const flat = flattenBackground(
      plane(30, 9, (x, y) => (y === 4 && x % 6 === 0 ? lit(x) * 0.3 : lit(x))),
      4,
    )
    expect(Math.abs((flat.data[1 * 30 + 10] ?? 0) - 255)).toBeLessThan(1)
    expect(Math.abs((flat.data[1 * 30 + 23] ?? 0) - 255)).toBeLessThan(1)
    expect(flat.data[4 * 30 + 12]).toBeLessThan(100)
    expect(flat.data[4 * 30 + 24]).toBeLessThan(100)
  })
})

describe('morphology and geometry', () => {
  test('closeRows bridges gaps narrower than the window and keeps wider ones', () => {
    expect(rowsOf(closeRows(mask(['1101000011']), 3))).toEqual(['1111000011'])
  })

  test('labelComponents joins 8-connected pixels and separates the rest', () => {
    const { count, labels } = labelComponents(
      mask(['1100', '0010', '0000', '1001']),
    )
    expect(count).toBe(3)
    expect(labels[0]).toBe(labels[6])
    expect(labels[12]).not.toBe(labels[15])
  })

  test('transpose swaps rows and columns', () => {
    const t = transpose(plane(3, 2, (x, y) => y * 3 + x))
    expect(t.width).toBe(2)
    expect(t.height).toBe(3)
    expect(Array.from(t.data)).toEqual([0, 3, 1, 4, 2, 5])
  })

  test('rotatePlane turns a direction at the given angle horizontal and maps points back', () => {
    const diagonal = plane(41, 41, (x, y) => (x === y ? 1 : 0))
    const { plane: turned, toSource } = rotatePlane(diagonal, Math.PI / 4)
    const middleRow = Math.round(turned.height / 2)
    const lit = Array.from(
      turned.data.slice(
        middleRow * turned.width,
        (middleRow + 1) * turned.width,
      ),
    ).filter(Boolean).length
    expect(lit).toBeGreaterThan(40)
    const back = toSource(turned.width / 2, turned.height / 2)
    expect(Math.abs(back.x - 20.5)).toBeLessThan(1e-9)
    expect(Math.abs(back.y - 20.5)).toBeLessThan(1e-9)
  })
})

// ---- clipRange: histogram replacement for sorting the whole plane ----

/** The sort-based 2-98 % clip that clipRange replaces (the top index kept inside the array for clip 0). */
function sortedClip(
  data: Float32Array,
  clip: number,
): { low: number; high: number } {
  const sorted = Float32Array.from(data).sort()
  const last = sorted.length - 1
  return {
    low: sorted[Math.min(last, Math.floor(sorted.length * clip))] ?? NaN,
    high: sorted[Math.min(last, Math.floor(sorted.length * (1 - clip)))] ?? NaN,
  }
}

function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

describe('clipRange', () => {
  test('gives exactly the values the sorted 2-98 % clip gave, so OCR crops are unchanged', () => {
    // Exact, not just close: a sub-grey-level change of the stretch can flip an MRZ character (seen on a synthetic card).
    const random = seeded(7)
    const planes: Record<string, Float32Array> = {
      uniform: Float32Array.from({ length: 50_000 }, () => random() * 255),
      'mostly paper': Float32Array.from({ length: 80_000 }, () =>
        random() < 0.9 ? 230 + random() * 25 : random() * 80,
      ),
      'integer grey': Float32Array.from({ length: 30_000 }, () =>
        Math.round(random() * 255),
      ),
      flattened: Float32Array.from({ length: 40_000 }, () =>
        Math.min(
          255,
          (255 * random() * 200) / Math.max(1, 150 + random() * 100),
        ),
      ),
      'paper at 255': Float32Array.from({ length: 60_000 }, () =>
        random() < 0.97 ? 255 : random() * 255,
      ),
      'negative and signed zeros': Float32Array.from(
        { length: 20_000 },
        (_, i) => (i % 7 === 0 ? -0 : i % 5 === 0 ? 0 : (random() - 0.5) * 1e4),
      ),
      tiny: Float32Array.from([12, 200, 37, 255, 0]),
      single: Float32Array.from([42.5]),
    }
    for (const [name, data] of Object.entries(planes)) {
      for (const clip of [0.02, 0, 0.25]) {
        const want = sortedClip(data, clip)
        const got = clipRange(data, clip)
        expect(Object.is(got.low, want.low), `${name} clip ${clip} low`).toBe(
          true,
        )
        expect(
          Object.is(got.high, want.high),
          `${name} clip ${clip} high`,
        ).toBe(true)
      }
    }
  })

  test('handles a flat plane and an empty one, and leaves its input untouched', () => {
    expect(clipRange(new Float32Array(100).fill(128), 0.02)).toEqual({
      low: 128,
      high: 128,
    })
    expect(clipRange(new Float32Array(0), 0.02)).toEqual({ low: 0, high: 0 })
    const data = Float32Array.from([5, 1, 4, 2, 3])
    clipRange(data, 0.2)
    expect([...data]).toEqual([5, 1, 4, 2, 3])
  })

  // Coverage instrumentation slows the hand-written loop far more than the built-in sort, so the comparison means
  // nothing there (`pnpm test:coverage` sets COVERAGE); the plain `pnpm test` run still checks it.
  test.skipIf(process.env.COVERAGE !== undefined)(
    'takes a 2.4 M-pixel plane in linear time (well under the sort it replaces)',
    () => {
      const random = seeded(11)
      const data = Float32Array.from(
        { length: 2_400_000 },
        () => random() * 255,
      )
      const timeMs = (work: () => void): number => {
        const started = performance.now()
        work()
        return performance.now() - started
      }
      // The two take turns, and each keeps its fastest of five runs. A full parallel `pnpm test` loads the machine in
      // waves, so timing one after the other let a wave land on only one of them. The histogram is about 5 times
      // faster on an idle machine; a return to sorting would make the ratio about 1, which 2 still catches.
      const rounds = [0, 1, 2, 3, 4].map(() => ({
        histogram: timeMs(() => clipRange(data, 0.02)),
        sort: timeMs(() => sortedClip(data, 0.02)),
      }))
      const histogramMs = Math.min(...rounds.map((round) => round.histogram))
      const sortMs = Math.min(...rounds.map((round) => round.sort))
      expect(histogramMs).toBeLessThan(sortMs / 2)
    },
  )
})
