// The manual capture ("take the photo now"): the full multi-stage read of one copied frame. Locate the code lines,
// crop and level them, OCR, parse. Only when nothing located reads does it look harder (finer copy for small
// documents, diagonal angles), then fall back to fixed bands of the frame, all within the scan budget of
// scan-loop.ts. Browser-only.
import { analysisCopy, cropBand, prepareBand, releaseCanvas } from './image'
import type { SizedSource } from './image'
import { locateInPhoto } from './locate'
import type { Band } from './locate'
import { parseOcrText } from './mrz-parser'
import { recognize } from './ocr'
import type { ScanLimits } from './scan-loop'
import { runStages } from './scan-loop'
import type { ParsedMrz } from './types'

const MAX_BANDS = 3
const OCR_CHAR_HEIGHT = 36
// Long side of the analysis copies: the coarse ones suit documents that fill the frame, the fine one tiny ones.
const ANALYSIS_SIDES = Object.freeze({ normal: [1000, 500], fine: [2000] })
// Fractions of the frame height, used only when no located band reads.
const FALLBACKS = Object.freeze([
  { top: 0.6, bottom: 1 },
  { top: 0, bottom: 1 },
])

type Plan = () => HTMLCanvasElement

/** Plans for the best located bands, each in its likelier orientation first. */
function bandPlans(source: SizedSource, bands: readonly Band[]): Plan[] {
  return bands
    .filter((band) => band.length / band.charHeight >= 16)
    .slice(0, MAX_BANDS)
    .flatMap((band) =>
      [Boolean(band.upsideDown), !band.upsideDown].map(
        (rotate180) => () =>
          cropBand(source, band, { charHeight: OCR_CHAR_HEIGHT, rotate180 }),
      ),
    )
}

/** Stages of plans, built lazily so the slower ones cost nothing when an earlier stage reads. */
function planStages(source: SizedSource): ReadonlyArray<() => Plan[]> {
  const levels = (sides: readonly number[]) =>
    sides.map((side) => analysisCopy(source, side))
  return [
    () => bandPlans(source, locateInPhoto(levels(ANALYSIS_SIDES.normal))),
    () =>
      bandPlans(
        source,
        locateInPhoto(levels(ANALYSIS_SIDES.normal), { faint: true }),
      ),
    () => bandPlans(source, locateInPhoto(levels(ANALYSIS_SIDES.fine))),
    () =>
      bandPlans(
        source,
        locateInPhoto(levels(ANALYSIS_SIDES.normal), { diagonal: true }),
      ),
    () => FALLBACKS.map((band) => () => prepareBand(source, band)),
  ]
}

async function runPlan(
  plan: Plan,
): Promise<{ result: ParsedMrz | null; attempt: null }> {
  const crop = plan()
  try {
    return { result: await parseOcrText(await recognize(crop)), attempt: null }
  } finally {
    releaseCanvas(crop)
  }
}

/**
 * Try the plans stage by stage until one reads with valid check digits or the scan budget is spent; the reading
 * with the fewest failed check digits otherwise.
 */
export async function readMrz(
  source: SizedSource,
  limits?: ScanLimits,
  current: () => boolean = () => true,
): Promise<ParsedMrz | null> {
  const { best } = await runStages(planStages(source), {
    run: runPlan,
    ...(limits ? { limits } : {}),
    current,
    now: () => performance.now(),
  })
  return best
}
