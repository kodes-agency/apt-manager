import { test } from 'node:test'
import assert from 'node:assert/strict'
import { locateInPhoto, locateMrz, toPhotoBand } from '../src/locate.js'
import { renderDocument, td1Card, td1MrzCentre } from './synthetic-doc.mjs'

const DEG = Math.PI / 180
// Line direction is undirected: compare angles modulo 180°.
const angleGap = (a, b) => Math.abs(((((a - b) / DEG) % 180) + 270) % 180 - 90)

function assertFindsTd1(angle, { diagonal = false } = {}) {
  const [best] = locateMrz(td1Card({ angle }), { diagonal })
  const centre = td1MrzCentre({ angle })
  assert.ok(best, 'no band found')
  assert.equal(best.lineCount, 3)
  assert.ok(angleGap(best.angle, angle) < 1, `angle ${best.angle / DEG}° for ${angle / DEG}°`)
  assert.ok(Math.hypot(best.cx - centre.x, best.cy - centre.y) < 4, `centre (${best.cx}, ${best.cy})`)
  assert.ok(Math.abs(best.length - 30 * 11) < 15, `length ${best.length}`)
  assert.ok(Math.abs(best.charHeight - 12) < 3, `char height ${best.charHeight}`)
  return best
}

test('locateMrz finds the three code lines of a level TD1 card and their size', () => {
  const best = assertFindsTd1(0)
  assert.equal(best.upsideDown, false)
  assert.ok(Math.abs(best.pitch - 21) < 2)
})

test('locateMrz measures the tilt of a rotated card', () => {
  assertFindsTd1(7 * DEG)
  assertFindsTd1(-12 * DEG)
  assertFindsTd1(30 * DEG)
})

test('locateMrz finds a card photographed sideways (code lines vertical)', () => {
  assertFindsTd1(90 * DEG)
})

test('locateMrz hints that a card is upside down when the other print lies below the code lines', () => {
  const best = assertFindsTd1(180 * DEG)
  assert.equal(best.upsideDown, true)
})

test('locateMrz finds a diagonal card only in the diagonal scan', () => {
  assertFindsTd1(45 * DEG, { diagonal: true })
})

test('locateMrz prefers a two-line passport zone over shorter, uneven text lines', () => {
  const page = { cx: 320, cy: 260, width: 560, height: 380 }
  const fields = { left: 200, top: 30, lines: 6, chars: [14, 22, 9, 17, 25, 11], charHeight: 10, cellWidth: 9, pitch: 26 }
  const mrz = { left: 25, top: 300, lines: 2, chars: 44, charHeight: 11, cellWidth: 11.5, pitch: 22 }
  const [best] = locateMrz(renderDocument({ width: 640, height: 520, card: page, angle: 3 * DEG, blocks: [fields, mrz] }))
  assert.equal(best.lineCount, 2)
  assert.ok(Math.abs(best.length - 44 * 11.5) < 20, `length ${best.length}`)
})

test('locateMrz ranks a long block of equal text lines (a form, a page) below the real code lines', () => {
  const page = { left: 20, top: 20, lines: 6, chars: 33, charHeight: 12, cellWidth: 11, pitch: 21 }
  const image = renderDocument({
    width: 640,
    height: 520,
    card: { cx: 320, cy: 330, width: 400, height: 380 },
    angle: 0,
    blocks: [page, { left: 30, top: 300, lines: 3, chars: 30, charHeight: 12, cellWidth: 11, pitch: 21 }],
  })
  const [best] = locateMrz(image)
  assert.equal(best.lineCount, 3)
  assert.ok(best.cy > 420, `picked the band at y=${best.cy}`)
})

test('locateMrz returns nothing for a blank card', () => {
  const blank = renderDocument({ width: 320, height: 240, card: { cx: 160, cy: 120, width: 200, height: 120 }, angle: 0, blocks: [] })
  assert.deepEqual(locateMrz(blank), [])
})

test('toPhotoBand scales a band to photo pixels and adds a quiet zone around the lines', () => {
  const band = { cx: 100, cy: 50, angle: 0.1, length: 300, height: 50, lineCount: 3, charHeight: 10, pitch: 20, score: 1 }
  const photo = toPhotoBand(band, 4)
  assert.equal(photo.cx, 400)
  assert.equal(photo.cy, 200)
  assert.equal(photo.angle, 0.1)
  assert.equal(photo.charHeight, 40)
  assert.ok(photo.length > 300 * 4 && photo.height > 50 * 4)
  assert.ok(Object.isFrozen(photo))
})

/** Halve an RGBA image with a 2x2 box filter. */
function halve({ data, width, height }) {
  const w = Math.floor(width / 2)
  const h = Math.floor(height / 2)
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        const at = (dx, dy) => data[((2 * y + dy) * width + 2 * x + dx) * 4 + c]
        out[(y * w + x) * 4 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4
      }
    }
  }
  return { data: out, width: w, height: h }
}

test('locateInPhoto ranks bands from several scales together, in photo pixels', () => {
  const angle = 5 * DEG
  const photo = td1Card({ angle, width: 1280, height: 1040 })
  const levels = [
    { image: halve(photo), toSource: 2 },
    { image: halve(halve(photo)), toSource: 4 },
  ]
  const [best] = locateInPhoto(levels)
  const centre = td1MrzCentre({ angle, width: 1280, height: 1040 })
  assert.equal(best.lineCount, 3)
  assert.ok(Math.hypot(best.cx - centre.x, best.cy - centre.y) < 8, `centre (${best.cx}, ${best.cy})`)
  assert.ok(Math.abs(best.charHeight - 12) < 4, `char height ${best.charHeight}`)
  assert.ok(best.length > 30 * 11, 'length includes the quiet zone')
})
