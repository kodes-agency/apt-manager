// One step of the live scan on one camera frame (the area under the guide): look at it, and read the code lines or
// the front. The loop around these, and the screen, live in scanner.js. Browser-only.
import { bandGeometry, frameStats } from './guide.js'
import { analysisCopy, cropBand, prepareBand, releaseCanvas } from './image.js'
import { locateInPhoto } from './locate.js'
import { readWords, recognize } from './ocr.js'
import { parseMrzText } from './pipeline.js'

// Long sides of the analysis copies: as in reader.js, the coarse copy catches big or slightly blurred code lines.
const ANALYSIS_SIDES = Object.freeze([1000, 500])
const noProgress = () => {}

/**
 * Character heights of the code-line crop: the first for every read until one passes its check digits, then the
 * reads take turns, so the frames that must agree on the name (no check digit covers it, see name-votes.js) are
 * different crops rather than one steady crop misread alike twice.
 */
export const VOTE_CHAR_HEIGHTS = Object.freeze([36, 42, 30])

/**
 * Front passes take turns frame after frame: two scales and two page layouts, so agreeing frames are different crops.
 * The scales bring name print to the size the Bulgarian model read best (about 1.5x a 1000 px wide card).
 */
export const FRONT_PASSES = Object.freeze([
  Object.freeze({ width: 1600, pageMode: 'SPARSE_TEXT' }),
  Object.freeze({ width: 2000, pageMode: 'SPARSE_TEXT' }),
  Object.freeze({ width: 1600, pageMode: 'AUTO' }),
])

/**
 * @typedef {import('./guide.js').FrameStats & { band: import('./locate.js').Band | null,
 *   geometry: import('./guide.js').BandGeometry | null }} FrameLook
 */

/** Run an OCR read on a crop made for it, then free the crop. */
async function readThenRelease(crop, read) {
  try {
    return await read(crop)
  } finally {
    releaseCanvas(crop)
  }
}

/**
 * Light, glare and the likeliest code-line band of a frame (synchronous, main thread).
 * @param {HTMLCanvasElement} frame
 * @returns {FrameLook}
 */
export function lookAtFrame(frame) {
  const levels = ANALYSIS_SIDES.map((side) => analysisCopy(frame, side))
  const stats = frameStats(levels[levels.length - 1].image)
  const [band = null] = locateInPhoto(levels)
  return { ...stats, band, geometry: band ? bandGeometry(band, frame) : null }
}

/**
 * Light and glare only, for the front.
 * @param {HTMLCanvasElement} frame
 * @returns {import('./guide.js').FrameStats}
 */
export function frameLight(frame) {
  return frameStats(analysisCopy(frame, ANALYSIS_SIDES[1]).image)
}

/**
 * OCR one band and parse it. `flip` reads it the other way up from the localisation's hint (every other failed read
 * tries that, in case the hint is wrong).
 * @param {HTMLCanvasElement} frame
 * @param {import('./locate.js').Band} band
 * @param {boolean} flip
 * @param {number} [charHeight] one of VOTE_CHAR_HEIGHTS
 * @returns {Promise<import('./reader.js').PlacedResult | null>}
 */
export async function readBand(frame, band, flip, charHeight = VOTE_CHAR_HEIGHTS[0]) {
  const rotate180 = Boolean(band.upsideDown) !== flip
  const text = await readThenRelease(cropBand(frame, band, { charHeight, rotate180 }), (crop) => recognize(crop, noProgress))
  const result = parseMrzText(text)
  return result && Object.freeze({ ...result, placement: Object.freeze({ band, rotate180 }) })
}

/** A passport data page is 125 mm wide against a card's 85.6 mm: the same print is this much smaller in the frame. */
export const PAGE_SCALE = 125 / 85.6

/**
 * Read the words and dates of a front frame with one of the FRONT_PASSES, scaled up by PAGE_SCALE for a passport page.
 * @param {HTMLCanvasElement} frame
 * @param {'eng' | 'bul'} model
 * @param {number} frameIndex
 * @param {'card' | 'page'} shape
 */
export async function readFrontFrame(frame, model, frameIndex, shape) {
  const pass = FRONT_PASSES[frameIndex % FRONT_PASSES.length]
  const width = Math.round(pass.width * (shape === 'page' ? PAGE_SCALE : 1))
  return readThenRelease(prepareBand(frame, { top: 0, bottom: 1, width }), (crop) => readWords(crop, model, pass.pageMode))
}
