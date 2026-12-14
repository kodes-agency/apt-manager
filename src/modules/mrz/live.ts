// Locate a strip for preview guidance or verify text on a captured photo.
import { MIN_SHARPNESS, strokeSharpness } from './focus'
import { bandGeometry, frameStats, isReadable } from './guide'
import type { BandGeometry, FrameStats } from './guide'
import { analysisCopy, cropBand, releaseCanvas } from './image'
import { locateInPhoto } from './locate'
import type { Band } from './locate'
import { parseOcrText } from './mrz-parser'
import { recognize } from './ocr'
import type { ParsedMrz } from './types'

// Long sides of the analysis copies: the coarse copy catches big or slightly blurred code lines.
const ANALYSIS_SIDES = Object.freeze([1000, 500])

// Vary sharpening and scale to corroborate the unchecked name line.
// Include a larger unsharpened crop for clean but small print.
const CARD_CROPS = [
  { charHeight: 36, sharpenRadius: 4 },
  { charHeight: 30, sharpenRadius: 2 },
  { charHeight: 42, sharpenRadius: 0 },
  { charHeight: 30, sharpenRadius: 3 },
  { charHeight: 28, sharpenRadius: 3 },
] as const

const PAGE_CROPS = [
  { charHeight: 36, sharpenRadius: 3, horizontalGain: 8 },
  { charHeight: 36, sharpenRadius: 4, horizontalGain: 4 },
  CARD_CROPS[2],
  CARD_CROPS[1],
  CARD_CROPS[0],
  CARD_CROPS[3],
] as const

// Small, sharp print can lose strokes from aggressive sharpening.
// Retry at different scales on the original pixels.
const SMALL_PAGE_CROPS = [
  PAGE_CROPS[0],
  PAGE_CROPS[1],
  { charHeight: 30, sharpenRadius: 0 },
  { charHeight: 28, sharpenRadius: 2 },
  { charHeight: 44, sharpenRadius: 0 },
  CARD_CROPS[0],
  CARD_CROPS[2],
  { charHeight: 34, sharpenRadius: 4 },
  { charHeight: 34, sharpenRadius: 0 },
  CARD_CROPS[1],
] as const

export function verificationCrops(lines: number, height: number) {
  if (lines === 2 && height < 11) return SMALL_PAGE_CROPS
  return lines === 2 ? PAGE_CROPS : CARD_CROPS
}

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
  const candidates = (faint: boolean) =>
    locateInPhoto(levels, { faint }).map((band) => ({
      band,
      // The white border on a crop may extend outside a perfectly readable frame.
      geometry: bandGeometry(band.print, frame),
    }))
  const normal = candidates(false)
  const longRows = ({ geometry }: { geometry: BandGeometry }) =>
    isReadable(geometry) && geometry.fill >= 0.45
  const best =
    normal.find(longRows) ??
    candidates(true).find(longRows) ??
    normal.find(({ geometry }) => isReadable(geometry)) ??
    normal.at(0)
  return {
    ...stats,
    band: best?.band ?? null,
    geometry: best?.geometry ?? null,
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

/** One verification pass on the same captured image. */
export async function readBand(
  frame: HTMLCanvasElement,
  band: Band,
  plan: Pick<
    Parameters<typeof cropBand>[2],
    'charHeight' | 'sharpenRadius' | 'horizontalGain' | 'widthScale'
  >,
): Promise<{ reading: ParsedMrz | null; sharpness: number }> {
  const rotate180 = Boolean(band.upsideDown)
  let sharpness = 0
  const crop = cropBand(frame, band, {
    ...plan,
    rotate180,
    inspect: (ink) => {
      sharpness = strokeSharpness(ink, plan.charHeight)
    },
  })
  if (sharpness < MIN_SHARPNESS) {
    releaseCanvas(crop)
    return { reading: null, sharpness }
  }
  return { reading: await parseOcrText(await readThenRelease(crop)), sharpness }
}
