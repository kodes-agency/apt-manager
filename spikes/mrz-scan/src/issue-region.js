// Pure geometry for the date-of-issue read: the part of the document above a located MRZ band, where the printed
// date of issue sits (ID card backs and passport data pages alike), and the OCR passes over it. No DOM.

/**
 * Region size as a fraction of the band length, from ICAO sizes with some slack: an ID card's printed fields fill
 * ~0.42 of the code-line length above the band, a passport page's ~0.53. The crop is at most `maxWidth` pixels wide
 * so a big page stays quick to read.
 */
export const ABOVE_MRZ = Object.freeze({ TD1: 0.5, TD2: 0.6, TD3: 0.6, lengthFactor: 1.04, maxWidth: 2000 })

/**
 * OCR passes over the region, tried in order until two crops agree on a verified date. `charHeight` is the height the
 * code characters would have at the crop scale (the printed fields are smaller), `pageMode` a Tesseract page
 * segmentation mode. Sparse text at four scales (smallest and quickest first) agrees most often; the last pass reads
 * the 26 crop again with another page mode for layouts sparse text misses (same pixels as pass 3, so the two never
 * count as agreeing: see cropKeyOf). Chosen on the own specimens, degraded variants and synthetic documents (never
 * the held-out photos) for the two-pass agreement rule.
 */
export const ISSUE_PASSES = Object.freeze([
  Object.freeze({ charHeight: 20, pageMode: 'SPARSE_TEXT' }),
  Object.freeze({ charHeight: 32, pageMode: 'SPARSE_TEXT' }),
  Object.freeze({ charHeight: 26, pageMode: 'SPARSE_TEXT' }),
  Object.freeze({ charHeight: 40, pageMode: 'SPARSE_TEXT' }),
  Object.freeze({ charHeight: 26, pageMode: 'AUTO' }),
])

/**
 * Passes for a photo whose MRZ came from a fixed band (no located band): the crop is the whole photo at one fixed
 * scale (`charHeight` is not used), so only the page mode differs. The three modes can find a date one of them
 * misses, but they read one crop, so they can offer a date for checking and never verify it.
 */
export const WHOLE_PHOTO_PASSES = Object.freeze(
  ['SPARSE_TEXT', 'SINGLE_BLOCK', 'AUTO'].map((pageMode) => Object.freeze({ charHeight: 0, pageMode })),
)

/**
 * @typedef {{ cx: number, cy: number, angle: number, length: number, height: number, charHeight: number }} Region
 */

/**
 * Oriented region above an MRZ band (same angle and centre line), on the side away from the code lines; with
 * `rotate180` the document is upside down in the photo, so "above" is the other side.
 * @param {Region} band located MRZ band in photo coordinates (with its quiet-zone margins)
 * @param {{ format: string, rotate180?: boolean }} options MRZ format from the parsed code lines
 * @returns {Readonly<Region>} region to crop with cropBand (its `charHeight` is the code characters' height)
 */
export function regionAboveMrz(band, { format, rotate180 = false }) {
  const height = (ABOVE_MRZ[format] || ABOVE_MRZ.TD3) * band.length
  // Distance from the band centre to the region centre, towards the top of the document (negative v = up).
  const v = -(band.height / 2 + height / 2) * (rotate180 ? -1 : 1)
  return Object.freeze({
    cx: band.cx - v * Math.sin(band.angle),
    cy: band.cy + v * Math.cos(band.angle),
    angle: band.angle,
    length: band.length * ABOVE_MRZ.lengthFactor,
    height,
    charHeight: band.charHeight,
  })
}

/**
 * Character height to pass to cropBand for a pass: the pass's target, reduced when the crop would exceed maxWidth.
 * @param {Readonly<Region>} region
 * @param {number} target code-character height of the pass, in crop pixels
 * @returns {number}
 */
export function ocrCharHeight(region, target) {
  return Math.min(target, (ABOVE_MRZ.maxWidth * region.charHeight) / region.length)
}

/**
 * Which crop a pass reads: passes with the same key OCR the same pixels (only the page mode differs, or two scales
 * are capped to the same width), so their dates count as one read when passes must agree. Every whole-photo pass
 * (no region) reads the one crop.
 * @param {Readonly<Region> | null} region the region above the located band, or null for the whole photo
 * @param {{ charHeight: number }} pass
 * @returns {number | string}
 */
export function cropKeyOf(region, pass) {
  return region ? ocrCharHeight(region, pass.charHeight) : 'whole photo'
}
