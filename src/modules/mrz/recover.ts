// Last attempt on a failed two-line capture. No second exposure and no
// substitution of missing characters. Use different blur estimates at the
// native resolution, and re-locate the strip when the preview picked prose.
import { releaseCanvas } from './image'
import { lookAtFrame, readBand } from './live'
import type { Band } from './locate'
import { photoConsensus, sameDocument } from './name-votes'
import { restorationKernel, restoreImage } from './restore'
import type { ParsedMrz } from './types'

// Small strips benefit from stronger recovery. For larger letters use
// more regularisation and try a tighter crop to exclude nearby print.
function plan(
  sigma: number,
  noise: number,
  mode: 'locate' | 'original' | 'tight',
  { liftPaper = false, widthScale = 1, green = false } = {},
) {
  return {
    kernel: restorationKernel(sigma, noise, liftPaper),
    mode,
    widthScale,
    green,
  }
}
const small = [
  plan(1.2, 0.01, 'locate'),
  plan(1.35, 0.002, 'original'),
  plan(1.15, 0.003, 'original'),
  plan(1.35, 0.002, 'original', { green: true }),
  plan(1.45, 0.005, 'locate'),
  plan(1, 0.006, 'original'),
  plan(1.3, 0.002, 'tight'),
]
// Small blurred strokes can merge or split during OCR. Vary the
// horizontal sampling while keeping the entire two-line strip in view.
const narrow = [
  plan(1.35, 0.002, 'tight', { liftPaper: true, widthScale: 0.85 }),
  plan(1.35, 0.002, 'tight', {
    liftPaper: true,
    widthScale: 0.85,
    green: true,
  }),
  plan(1.3, 0.002, 'tight', { liftPaper: true, widthScale: 0.85 }),
]
const widePrint = [
  plan(1.45, 0.003, 'tight', { liftPaper: true, widthScale: 0.9 }),
  plan(1.4, 0.005, 'tight', { liftPaper: true, widthScale: 0.85, green: true }),
  plan(1.35, 0.002, 'tight', { liftPaper: true }),
  ...small,
]
const tiny = [...small, ...narrow]
const large = [
  plan(1.45, 0.005, 'locate', { liftPaper: true }),
  plan(1.4, 0.005, 'tight', { liftPaper: true }),
  plan(1.5, 0.005, 'tight', { liftPaper: true }),
  plan(1.45, 0.008, 'locate', { liftPaper: true }),
  plan(1.4, 0.003, 'tight', { liftPaper: true }),
]
const MAX_RESTORE_MS = 3500

function plausible(band: Band | null, width: number): band is Band {
  return (
    !!band &&
    band.lineCount === 2 &&
    band.length >= width * 0.45 &&
    band.length >= band.charHeight * 28
  )
}

function recoveryPlans(band: Band, width: number) {
  if (band.charHeight >= 14 || !plausible(band, width)) return large
  if (band.charHeight >= 11 || band.charHeight < 8) return small
  // A TD3 row has 44 columns. If even the estimated cell width
  // exceeds the letter height, start with the tighter crops.
  return band.length / 44 > band.charHeight ? widePrint : tiny
}

async function restoredReading(
  photo: HTMLCanvasElement,
  original: Band,
  attempt: ReturnType<typeof plan>,
) {
  const canvas = document.createElement('canvas')
  canvas.width = photo.width
  canvas.height = photo.height
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(photo, 0, 0)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    restoreImage(pixels, attempt.kernel, attempt.green)
    ctx.putImageData(pixels, 0, 0)
    const retry =
      attempt.mode === 'locate' ||
      attempt.mode === 'tight' ||
      !plausible(original, canvas.width)
        ? lookAtFrame(canvas).band
        : null
    const band = plausible(retry, canvas.width) ? retry : original
    if (!plausible(band, canvas.width)) return null
    // In a guided photo the strip sits at the bottom, or at the top
    // when inverted. Blurred page artwork can mislead the ink heuristic.
    const tight = attempt.mode === 'tight'
    const oriented = {
      ...band,
      height: band.height * (tight ? 0.8 : 1),
      upsideDown: band.cy < canvas.height / 2,
    }
    const { reading } = await readBand(canvas, oriented, {
      charHeight: tight ? 30 : 36,
      sharpenRadius: 0,
      widthScale: attempt.widthScale,
    })
    return reading?.valid &&
      reading.format === 'TD3' &&
      reading.fields.lastName &&
      !reading.nameLineRepaired
      ? reading
      : null
  } finally {
    releaseCanvas(canvas)
  }
}

export async function recoverPassport(
  photo: HTMLCanvasElement,
  band: Band,
  current: () => boolean,
  original: readonly ParsedMrz[],
): Promise<ParsedMrz | null> {
  const plans = recoveryPlans(band, photo.width)
  const votes: ParsedMrz[] = []
  const started = performance.now()
  for (const [index, attempt] of plans.entries()) {
    if (
      !current() ||
      performance.now() - started > MAX_RESTORE_MS ||
      votes.length + plans.length - index < 3
    )
      break
    const reading = await restoredReading(photo, band, attempt)
    if (!reading) continue
    if (votes.some((v) => !sameDocument(v, reading))) return null
    votes.push(reading)
    if (
      current() &&
      votes.length >= 3 &&
      photoConsensus(votes) &&
      photoConsensus([...original, ...votes])
    )
      return reading
  }
  return null
}
