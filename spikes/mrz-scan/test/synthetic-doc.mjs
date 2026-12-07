// Test-only renderer: draws blocks of character-like glyphs (two vertical strokes per cell) on a light card,
// rotated by an angle, into an RGBA buffer. Good enough to exercise MRZ localisation without a canvas.

const PAPER = 235
const INK = 30
const TABLE = 120

/**
 * @typedef {{ left: number, top: number, lines: number, chars: number[] | number, charHeight: number,
 *   cellWidth: number, pitch: number }} Block  doc-frame position; `chars` per line (number = same for all)
 */

function inkAt(blocks, u, v) {
  return blocks.some((block) => {
    const line = Math.floor((v - block.top) / block.pitch)
    if (line < 0 || line >= block.lines) return false
    if (v - block.top - line * block.pitch >= block.charHeight) return false
    const chars = Array.isArray(block.chars) ? block.chars[line] : block.chars
    const cell = Math.floor((u - block.left) / block.cellWidth)
    if (cell < 0 || cell >= chars) return false
    const x = (u - block.left - cell * block.cellWidth) / block.cellWidth
    return (x >= 0.1 && x < 0.28) || (x >= 0.55 && x < 0.73)
  })
}

/**
 * @param {{ width: number, height: number, card: { cx: number, cy: number, width: number, height: number },
 *   angle: number, blocks: Block[] }} spec  card centre/size in image pixels, angle in radians
 * @returns {{ data: Uint8ClampedArray, width: number, height: number }}
 */
export function renderDocument({ width, height, card, angle, blocks }) {
  const data = new Uint8ClampedArray(width * height * 4)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - card.cx
      const dy = y - card.cy
      const u = dx * cos + dy * sin + card.width / 2
      const v = -dx * sin + dy * cos + card.height / 2
      const onCard = u >= 0 && v >= 0 && u < card.width && v < card.height
      const value = !onCard ? TABLE : inkAt(blocks, u, v) ? INK : PAPER
      const o = (y * width + x) * 4
      data[o] = value
      data[o + 1] = value
      data[o + 2] = value
      data[o + 3] = 255
    }
  }
  return { data, width, height }
}

const MRZ_GLYPH = Object.freeze({ charHeight: 12, cellWidth: 11, pitch: 21 })

/** A TD1-like card: a few short field lines at the top, three 30-character code lines at the bottom. */
export function td1Card({ angle = 0, width = 640, height = 520, extraBlocks = [] } = {}) {
  const card = { cx: width / 2, cy: height / 2, width: 380, height: 240 }
  const fields = { left: 20, top: 20, lines: 4, chars: [12, 18, 9, 15], charHeight: 9, cellWidth: 8, pitch: 22 }
  const mrz = { left: 25, top: 160, lines: 3, chars: 30, ...MRZ_GLYPH }
  return renderDocument({ width, height, card, angle, blocks: [fields, mrz, ...extraBlocks] })
}

/** Where the centre of the TD1 code lines lands in the image for `td1Card` with the same angle and size. */
export function td1MrzCentre({ angle = 0, width = 640, height = 520 } = {}) {
  const u = 25 + (30 * MRZ_GLYPH.cellWidth) / 2 - 380 / 2
  const v = 160 + (2 * MRZ_GLYPH.pitch + MRZ_GLYPH.charHeight) / 2 - 240 / 2
  return { x: width / 2 + u * Math.cos(angle) - v * Math.sin(angle), y: height / 2 + u * Math.sin(angle) + v * Math.cos(angle) }
}
