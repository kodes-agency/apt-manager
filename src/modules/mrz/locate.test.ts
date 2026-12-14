import { describe, expect, test } from 'vitest'
import { locateInPhoto, locateMrz, toPhotoBand } from './locate'
import type { Band, RgbaImage } from './locate'
import {
  renderDocument,
  td1Card,
  td1MrzCentre,
} from './synthetic-doc.test-support'

const DEG = Math.PI / 180
// Line direction is undirected: compare angles modulo 180°.
const angleGap = (a: number, b: number): number =>
  Math.abs((((((a - b) / DEG) % 180) + 270) % 180) - 90)

function expectFindsTd1(angle: number, { diagonal = false } = {}): Band {
  const best = locateMrz(td1Card({ angle }), { diagonal }).at(0)
  const centre = td1MrzCentre({ angle })
  if (!best) throw new Error('no band found')
  expect(best.lineCount).toBe(3)
  expect(angleGap(best.angle, angle)).toBeLessThan(1)
  expect(
    Math.hypot(best.cx - centre.x, best.cy - centre.y),
    `centre (${best.cx}, ${best.cy})`,
  ).toBeLessThan(4)
  expect(Math.abs(best.length - 30 * 11)).toBeLessThan(15)
  expect(Math.abs(best.charHeight - 12)).toBeLessThan(3)
  return best
}

describe('locateMrz', () => {
  test('finds the three code lines of a level TD1 card and their size', () => {
    const best = expectFindsTd1(0)
    expect(best.upsideDown).toBe(false)
    expect(Math.abs(best.pitch - 21)).toBeLessThan(2)
  })

  test('measures the tilt of a rotated card', () => {
    expectFindsTd1(7 * DEG)
    expectFindsTd1(-12 * DEG)
    expectFindsTd1(30 * DEG)
  })

  test('finds a card photographed sideways (code lines vertical)', () => {
    expectFindsTd1(90 * DEG)
  })

  test('hints that a card is upside down when the other print lies below the code lines', () => {
    expect(expectFindsTd1(180 * DEG).upsideDown).toBe(true)
  })

  test('finds a diagonal card only in the diagonal scan', () => {
    expectFindsTd1(45 * DEG, { diagonal: true })
  })

  test('prefers a two-line passport zone over shorter, uneven text lines', () => {
    const page = { cx: 320, cy: 260, width: 560, height: 380 }
    const fields = {
      left: 200,
      top: 30,
      lines: 6,
      chars: [14, 22, 9, 17, 25, 11],
      charHeight: 10,
      cellWidth: 9,
      pitch: 26,
    }
    const mrz = {
      left: 25,
      top: 300,
      lines: 2,
      chars: 44,
      charHeight: 11,
      cellWidth: 11.5,
      pitch: 22,
    }
    const best = locateMrz(
      renderDocument({
        width: 640,
        height: 520,
        card: page,
        angle: 3 * DEG,
        blocks: [fields, mrz],
      }),
    ).at(0)
    expect(best?.lineCount).toBe(2)
    expect(Math.abs((best?.length ?? 0) - 44 * 11.5)).toBeLessThan(20)
  })

  test('ranks a long block of equal text lines (a form, a page) below the real code lines', () => {
    const page = {
      left: 20,
      top: 20,
      lines: 6,
      chars: 33,
      charHeight: 12,
      cellWidth: 11,
      pitch: 21,
    }
    const image = renderDocument({
      width: 640,
      height: 520,
      card: { cx: 320, cy: 330, width: 400, height: 380 },
      angle: 0,
      blocks: [
        page,
        {
          left: 30,
          top: 300,
          lines: 3,
          chars: 30,
          charHeight: 12,
          cellWidth: 11,
          pitch: 21,
        },
      ],
    })
    const best = locateMrz(image).at(0)
    expect(best?.lineCount).toBe(3)
    expect(best?.cy).toBeGreaterThan(420)
  })

  test('returns nothing for a blank card', () => {
    const blank = renderDocument({
      width: 320,
      height: 240,
      card: { cx: 160, cy: 120, width: 200, height: 120 },
      angle: 0,
      blocks: [],
    })
    expect(locateMrz(blank)).toEqual([])
  })
})

describe('toPhotoBand', () => {
  test('scales a band to photo pixels and adds a quiet zone around the lines', () => {
    const band: Band = {
      cx: 100,
      cy: 50,
      angle: 0.1,
      length: 300,
      height: 50,
      lineCount: 3,
      charHeight: 10,
      pitch: 20,
      score: 1,
    }
    const photo = toPhotoBand(band, 4)
    expect(photo.print).toEqual({
      cx: 400,
      cy: 200,
      length: 1200,
      height: 200,
      angle: 0.1,
      charHeight: 40,
    })
    expect(photo.cx).toBe(400)
    expect(photo.cy).toBe(200)
    expect(photo.angle).toBe(0.1)
    expect(photo.charHeight).toBe(40)
    expect(photo.length).toBeGreaterThan(300 * 4)
    expect(photo.height).toBeGreaterThan(50 * 4)
    expect(Object.isFrozen(photo)).toBe(true)
  })
})

/** Halve an RGBA image with a 2x2 box filter. */
function halve({ data, width, height }: RgbaImage): RgbaImage {
  const w = Math.floor(width / 2)
  const h = Math.floor(height / 2)
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        const at = (dx: number, dy: number): number =>
          data[((2 * y + dy) * width + 2 * x + dx) * 4 + c] ?? 0
        out[(y * w + x) * 4 + c] =
          (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4
      }
    }
  }
  return { data: out, width: w, height: h }
}

describe('locateInPhoto', () => {
  test('ranks bands from several scales together, in photo pixels', () => {
    const angle = 5 * DEG
    const photo = td1Card({ angle, width: 1280, height: 1040 })
    const levels = [
      { image: halve(photo), toSource: 2 },
      { image: halve(halve(photo)), toSource: 4 },
    ]
    const best = locateInPhoto(levels).at(0)
    const centre = td1MrzCentre({ angle, width: 1280, height: 1040 })
    if (!best) throw new Error('no band found')
    expect(best.lineCount).toBe(3)
    expect(Math.hypot(best.cx - centre.x, best.cy - centre.y)).toBeLessThan(8)
    expect(Math.abs(best.charHeight - 12)).toBeLessThan(4)
    expect(best.length, 'length includes the quiet zone').toBeGreaterThan(
      30 * 11,
    )
  })
})
