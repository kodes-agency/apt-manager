// Reads the MRZ of a decoded photo: locate the code lines, crop and level them, OCR, parse. Only when nothing
// located reads does it look harder (finer copy for small documents, diagonal angles), then fall back to fixed
// bands of the photo, all within the scan budget of scan-loop.js. Browser-only.
import { locateInPhoto } from './locate.js'
import { parseMrzText } from './pipeline.js'
import { analysisCopy, cropBand, prepareBand } from './image.js'
import { recognize } from './ocr.js'
import { placementOf, runStages, shownLines } from './scan-loop.js'

const MAX_BANDS = 3
const OCR_CHAR_HEIGHT = 36
// Long side of the analysis copies: the coarse one suits documents that fill the frame, the fine one tiny ones.
const ANALYSIS_SIDES = Object.freeze({ normal: [1000, 500], fine: [2000] })
// Fractions of the photo height, used only when no located band reads.
const FALLBACKS = Object.freeze([
  { name: 'bottom 40%', top: 0.6, bottom: 1 },
  { name: 'full photo', top: 0, bottom: 1 },
])

/**
 * Where the code lines that read were: the located band and its reading orientation, or null for a fixed band of
 * the photo. Nothing reads it since the printed date-of-issue read was removed (decision 77); remove it when porting.
 * @typedef {{ band: import('./locate.js').Band, rotate180: boolean } | null} Placement
 * @typedef {{ name: string, crop: () => HTMLCanvasElement, placement: Placement }} Plan
 * @typedef {{ strategy: string, ms: number, format: string | null, valid: boolean, invalidFields: string[],
 *   lines: string[] }} Attempt `lines`: the code lines of a valid reading only (see shownLines)
 * @typedef {import('./pipeline.js').MrzResult & { placement: Placement }} PlacedResult
 */

/** Plans for the best located bands, each in its likelier orientation first. */
function bandPlans(source, bands, label) {
  return bands.slice(0, MAX_BANDS).flatMap((band, index) =>
    [Boolean(band.upsideDown), !band.upsideDown].map((rotate180) => ({
      name: `${label} ${index + 1}${rotate180 ? ' upside down' : ''}`,
      crop: () => cropBand(source, band, { charHeight: OCR_CHAR_HEIGHT, rotate180 }),
      placement: Object.freeze({ band, rotate180 }),
    })),
  )
}

/** Stages of plans, built lazily so the slower ones cost nothing when an earlier stage reads. */
function planStages(source) {
  const levels = (sides) => sides.map((side) => analysisCopy(source, side))
  return [
    () => bandPlans(source, locateInPhoto(levels(ANALYSIS_SIDES.normal)), 'band'),
    () => bandPlans(source, locateInPhoto(levels(ANALYSIS_SIDES.fine)), 'small band'),
    () => bandPlans(source, locateInPhoto(levels(ANALYSIS_SIDES.normal), { diagonal: true }), 'diagonal band'),
    () => FALLBACKS.map((band) => ({ name: band.name, crop: () => prepareBand(source, band), placement: null })),
  ]
}

/** @returns {Promise<{ result: PlacedResult | null, attempt: Attempt }>} */
async function runAttempt(plan) {
  const started = performance.now()
  const text = await recognize(plan.crop(), () => {})
  const result = parseMrzText(text)
  return {
    result: result && Object.freeze({ ...result, placement: plan.placement }),
    attempt: {
      strategy: plan.name,
      ms: Math.round(performance.now() - started),
      format: result ? result.format : null,
      valid: Boolean(result && result.valid),
      invalidFields: result ? result.invalidFields : [],
      lines: shownLines(result),
    },
  }
}

/**
 * Try the plans stage by stage until one reads with valid check digits or the scan budget is spent. A reading from a
 * fixed band of the photo borrows the placement of a located band only when that band's reading passed its check
 * digits (see placementOf).
 * @param {CanvasImageSource & { width: number, height: number }} source decoded photo
 * @param {(stepName: string) => void} onStep
 * @returns {Promise<{ best: PlacedResult | null, attempts: Attempt[] }>}
 */
export async function readMrz(source, onStep) {
  let readings = []
  const run = async (plan) => {
    onStep(plan.name)
    const outcome = await runAttempt(plan)
    if (outcome.result) readings = [...readings, outcome.result]
    return outcome
  }
  const { best, attempts } = await runStages(planStages(source), { run, now: () => performance.now() })
  const placement = placementOf(best, readings)
  return { best: best && placement !== best.placement ? Object.freeze({ ...best, placement }) : best, attempts }
}
