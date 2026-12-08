// One step of the live scan on one camera frame (the area under the guide): look at it, and read its code lines. The
// loop around these is in live-scanner.ts. Browser-only.
import { bandGeometry, frameStats } from './guide'
import type { BandGeometry, FrameStats } from './guide'
import { analysisCopy, cropBand, releaseCanvas } from './image'
import { locateInPhoto } from './locate'
import type { Band } from './locate'
import { parseOcrText } from './mrz-parser'
import { recognize } from './ocr'
import type { ParsedMrz } from './types'

// Long sides of the analysis copies: the coarse copy catches big or slightly blurred code lines.
const ANALYSIS_SIDES = Object.freeze([1000, 500])

/**
 * Character heights of the code-line crop: the first for every read until one passes its check digits, then the
 * reads take turns, so the frames that must agree on the name (no check digit covers it, see name-votes.ts) are
 * different crops rather than one steady crop misread alike twice.
 */
export const VOTE_CHAR_HEIGHTS: readonly number[] = Object.freeze([36, 42, 30])
const DEFAULT_CHAR_HEIGHT = 36

export interface FrameLook extends FrameStats {
  readonly band: Band | null
  readonly geometry: BandGeometry | null
}

/** Light, glare and the likeliest code-line band of a frame (synchronous, main thread). */
export function lookAtFrame(frame: HTMLCanvasElement): FrameLook {
  const levels = ANALYSIS_SIDES.map((side) => analysisCopy(frame, side))
  const smallest = levels.at(-1)
  const stats = smallest
    ? frameStats(smallest.image)
    : { brightness: 0, glare: 0 }
  const [band = null] = locateInPhoto(levels)
  return {
    ...stats,
    band,
    geometry: band ? bandGeometry(band, frame) : null,
  }
}

/** OCR a crop made for it, then free the crop. */
async function readThenRelease(crop: HTMLCanvasElement): Promise<string> {
  try {
    return await recognize(crop)
  } finally {
    releaseCanvas(crop)
  }
}

/**
 * OCR one band and parse it. `flip` reads it the other way up from the localisation's hint (every other failed read
 * tries that, in case the hint is wrong).
 */
export async function readBand(
  frame: HTMLCanvasElement,
  band: Band,
  flip: boolean,
  charHeight = DEFAULT_CHAR_HEIGHT,
): Promise<ParsedMrz | null> {
  const rotate180 = Boolean(band.upsideDown) !== flip
  const text = await readThenRelease(
    cropBand(frame, band, { charHeight, rotate180 }),
  )
  return parseOcrText(text)
}
