// Canvas helpers: a small copy of a frame for analysis, crops of the code lines made ready for OCR, and freeing a
// canvas's pixels as soon as it has been read. Browser-only except `fitSize`.
import { clipRange, flattenBackground, inkPlane } from './morph'
import type { AnalysisLevel } from './locate'
import type { LocatedBand, Size } from './guide'

const OCR_TARGET_WIDTH = 1800
const BORDER_PX = 12
const CONTRAST_CLIP = 0.02
// Paper-brightness window for band crops, as a fraction of the character height.
const PAPER_RADIUS = 0.6

/** A drawable picture that knows its size (a canvas, a decoded image). */
export type SizedSource = CanvasImageSource & Size

function context2d(
  canvas: HTMLCanvasElement,
  readable: boolean,
): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: readable })
  if (ctx === null) throw new Error('No 2D canvas context')
  return ctx
}

/**
 * Size that fits `width` × `height` within `maxSide` on its long side, keeping the aspect ratio; never enlarges,
 * never below 1 px.
 */
export function fitSize(width: number, height: number, maxSide: number): Size {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/**
 * Size `canvas` to fit the source within `maxSide` on its long side and draw it with high-quality smoothing, so thin
 * strokes survive the downscale. `readable` asks for a canvas tuned for getImageData (only on a fresh canvas).
 */
function drawScaled(
  canvas: HTMLCanvasElement,
  source: SizedSource,
  maxSide: number,
  readable: boolean,
): HTMLCanvasElement {
  const size = fitSize(source.width, source.height, maxSide)
  canvas.width = size.width
  canvas.height = size.height
  const ctx = context2d(canvas, readable)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

/**
 * Free a canvas's pixels now. iOS Safari caps the memory of all canvases together and frees them only on garbage
 * collection, so canvases made for every camera frame are released as soon as they have been read. It also wipes
 * the picture: nothing of the frame stays behind.
 */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0
  canvas.height = 0
}

/** A small RGBA copy of the source for finding the code lines, and the factor back to source pixels. */
export function analysisCopy(
  source: SizedSource,
  longSide: number,
): AnalysisLevel {
  const canvas = drawScaled(
    document.createElement('canvas'),
    source,
    longSide,
    true,
  )
  const image = context2d(canvas, true).getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  )
  const toSource = source.width / canvas.width
  releaseCanvas(canvas)
  return { image, toSource }
}

/**
 * Ink channel (brightest of R, G, B: keeps black print, fades coloured security print), optionally flattened
 * against the local paper brightness, with a 2-98 % stretch.
 */
function inkContrast(imageData: ImageData, paperRadius = 0): ImageData {
  const { data, width, height } = imageData
  const plane = inkPlane(data, width, height)
  const ink = (paperRadius > 0 ? flattenBackground(plane, paperRadius) : plane)
    .data
  const { low, high } = clipRange(ink, CONTRAST_CLIP)
  const range = Math.max(1, high - low)
  const out = new ImageData(width, height)
  for (let i = 0; i < ink.length; i += 1) {
    const value = (((ink[i] ?? 0) - low) * 255) / range
    out.data[i * 4] = value
    out.data[i * 4 + 1] = value
    out.data[i * 4 + 2] = value
    out.data[i * 4 + 3] = 255
  }
  return out
}

/**
 * Boost stroke edges on a grey OCR crop. Compare with four neighbours a small
 * fraction of a character away, leaving the white border and alpha alone.
 */
export function sharpenInk(
  { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>,
  radius: number,
  horizontalGain?: number,
): void {
  const pixels = data.slice()
  const dx = radius * 4
  const dy = dx * width
  const horizontal = horizontalGain ?? 3
  const vertical = horizontalGain ? 2 : 3
  for (let y = radius; y < height - radius; y += 1) {
    for (let x = radius; x < width - radius; x += 1) {
      const i = (y * width + x) * 4
      const center = pixels[i] ?? 0
      const across = ((pixels[i - dx] ?? 0) + (pixels[i + dx] ?? 0)) / 2
      const along = ((pixels[i - dy] ?? 0) + (pixels[i + dy] ?? 0)) / 2
      const value =
        center + horizontal * (center - across) + vertical * (center - along)
      data[i] = value
      data[i + 1] = value
      data[i + 2] = value
    }
  }
}

/**
 * Crop an oriented band (in source coordinates) out of the source, level it, scale it so characters are
 * `charHeight` pixels tall, and make it OCR-ready (ink channel, lighting flattened, contrast stretch, white border).
 * Parts of the band outside the source stay white.
 */
export function cropBand(
  source: CanvasImageSource,
  band: LocatedBand,
  options: {
    readonly charHeight: number
    readonly rotate180?: boolean
    readonly sharpenRadius?: number
    readonly horizontalGain?: number
    readonly widthScale?: number
    readonly inspect?: (ink: ImageData) => void
  },
): HTMLCanvasElement {
  const { charHeight, rotate180 = false } = options
  const scale = charHeight / band.charHeight
  const scaleX = scale * (options.widthScale ?? 1)
  const innerWidth = Math.round(band.length * scaleX)
  const innerHeight = Math.round(band.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = innerWidth + BORDER_PX * 2
  canvas.height = innerHeight + BORDER_PX * 2
  const ctx = context2d(canvas, true)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.beginPath()
  ctx.rect(BORDER_PX, BORDER_PX, innerWidth, innerHeight)
  ctx.clip()
  ctx.translate(canvas.width / 2, canvas.height / 2)
  if (rotate180) ctx.rotate(Math.PI)
  ctx.scale(scaleX, scale)
  ctx.rotate(-band.angle)
  ctx.translate(-band.cx, -band.cy)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0)
  ctx.restore()
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const ink = inkContrast(pixels, Math.round(PAPER_RADIUS * charHeight))
  options.inspect?.(ink)
  if (options.sharpenRadius)
    sharpenInk(ink, options.sharpenRadius, options.horizontalGain)
  ctx.putImageData(ink, 0, 0)
  return canvas
}

/**
 * Crop a horizontal band (fractions of the height), scaled to the OCR width, converted to grey with a contrast
 * stretch and a white border. For the manual capture's last resort, when no code lines were located.
 */
export function prepareBand(
  source: SizedSource,
  band: { readonly top: number; readonly bottom: number },
): HTMLCanvasElement {
  const sy = Math.round(source.height * band.top)
  const sh = Math.max(1, Math.round(source.height * (band.bottom - band.top)))
  const scale = OCR_TARGET_WIDTH / source.width
  const width = OCR_TARGET_WIDTH + BORDER_PX * 2
  const height = Math.round(sh * scale) + BORDER_PX * 2
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = context2d(canvas, true)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(
    source,
    0,
    sy,
    source.width,
    sh,
    BORDER_PX,
    BORDER_PX,
    OCR_TARGET_WIDTH,
    height - BORDER_PX * 2,
  )
  ctx.putImageData(inkContrast(ctx.getImageData(0, 0, width, height)), 0, 0)
  return canvas
}
