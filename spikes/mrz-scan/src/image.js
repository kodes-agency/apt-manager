// Image helpers: decode a photo into a size-capped canvas, make a small copy for analysis, crop bands for OCR.
// Browser-only except `fitSize`.
import { clipRange, flattenBackground, inkPlane } from './morph.js'

// Long-side cap for the decoded photo. A 24 MP phone photo kept whole is ~96 MB of pixels, redrawn for every crop;
// 4096 px keeps a 12 MP photo at full resolution (enough for small documents) and stays under iOS Safari's
// canvas area limit.
export const MAX_SOURCE_SIDE = 4096
const OCR_TARGET_WIDTH = 1800
const BORDER_PX = 12
const CONTRAST_CLIP = 0.02
// Paper-brightness window for band crops, as a fraction of the character height.
const PAPER_RADIUS = 0.6

/**
 * Size that fits `width` × `height` within `maxSide` on its long side, keeping the aspect ratio; never enlarges,
 * never below 1 px.
 * @param {number} width
 * @param {number} height
 * @param {number} maxSide
 * @returns {{ width: number, height: number }}
 */
export function fitSize(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Decode a photo file, honouring EXIF orientation, into a canvas capped at MAX_SOURCE_SIDE on its long side.
 * The full-resolution bitmap is released straight away.
 * @param {Blob} file
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function decodePhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    return drawScaled(document.createElement('canvas'), bitmap, MAX_SOURCE_SIDE)
  } finally {
    bitmap.close()
  }
}

/**
 * Size `canvas` to fit the photo within `maxSide` on its long side and draw it with high-quality smoothing, so thin
 * strokes survive the downscale. `readable` asks for a canvas tuned for getImageData (only on a fresh canvas).
 * @param {HTMLCanvasElement} canvas
 * @param {CanvasImageSource & { width: number, height: number }} source
 * @param {number} maxSide
 * @param {{ readable?: boolean }} [options]
 * @returns {HTMLCanvasElement} the same canvas
 */
export function drawScaled(canvas, source, maxSide, { readable = false } = {}) {
  const size = fitSize(source.width, source.height, maxSide)
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d', { willReadFrequently: readable })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

/**
 * Small RGBA copy of the photo for MRZ localisation, and the factor that maps its coordinates back to the photo.
 * @param {CanvasImageSource & { width: number, height: number }} source
 * @param {number} longSide
 * @returns {{ image: ImageData, toSource: number }}
 */
export function analysisCopy(source, longSide) {
  const canvas = drawScaled(document.createElement('canvas'), source, longSide, { readable: true })
  const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  const toSource = source.width / canvas.width
  releaseCanvas(canvas)
  return { image, toSource }
}

/**
 * Free a canvas's pixels now. iOS Safari caps the memory of all canvases together and frees them only on garbage
 * collection, so canvases made for every camera frame are released as soon as they have been read.
 * @param {HTMLCanvasElement} canvas
 */
export function releaseCanvas(canvas) {
  canvas.width = 0
  canvas.height = 0
}

/**
 * A copy of a canvas that the next camera frame will not overwrite.
 * @param {HTMLCanvasElement} source
 * @returns {HTMLCanvasElement}
 */
export function copyCanvas(source) {
  const canvas = document.createElement('canvas')
  canvas.width = source.width
  canvas.height = source.height
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0)
  return canvas
}

/**
 * Crop an oriented band (in photo coordinates) out of the photo, level it, scale it so characters are
 * `charHeight` pixels tall, and make it OCR-ready (ink channel, lighting flattened, contrast stretch, white border).
 * Parts of the band outside the photo stay white.
 * @param {CanvasImageSource} source
 * @param {{ cx: number, cy: number, angle: number, length: number, height: number, charHeight: number }} band
 * @param {{ charHeight: number, rotate180?: boolean }} options
 * @returns {HTMLCanvasElement}
 */
export function cropBand(source, band, { charHeight, rotate180 = false }) {
  const scale = charHeight / band.charHeight
  const innerWidth = Math.round(band.length * scale)
  const innerHeight = Math.round(band.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = innerWidth + BORDER_PX * 2
  canvas.height = innerHeight + BORDER_PX * 2
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.beginPath()
  ctx.rect(BORDER_PX, BORDER_PX, innerWidth, innerHeight)
  ctx.clip()
  ctx.translate(canvas.width / 2, canvas.height / 2)
  if (rotate180) ctx.rotate(Math.PI)
  ctx.scale(scale, scale)
  ctx.rotate(-band.angle)
  ctx.translate(-band.cx, -band.cy)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0)
  ctx.restore()
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  ctx.putImageData(inkContrast(pixels, Math.round(PAPER_RADIUS * charHeight)), 0, 0)
  return canvas
}

/**
 * Crop a horizontal band (fractions of the height), optionally rotated 180°, scaled to `width` (default: the OCR
 * width), converted to grey with a min/max contrast stretch and a white border.
 * @param {CanvasImageSource & { width: number, height: number }} source
 * @param {{ top: number, bottom: number, rotate180?: boolean, width?: number }} band
 * @returns {HTMLCanvasElement}
 */
export function prepareBand(source, { top, bottom, rotate180 = false, width: targetWidth = OCR_TARGET_WIDTH }) {
  const sy = Math.round(source.height * top)
  const sh = Math.max(1, Math.round(source.height * (bottom - top)))
  const scale = targetWidth / source.width
  const width = targetWidth + BORDER_PX * 2
  const height = Math.round(sh * scale) + BORDER_PX * 2
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  if (rotate180) {
    ctx.translate(width, height)
    ctx.rotate(Math.PI)
  }
  ctx.drawImage(source, 0, sy, source.width, sh, BORDER_PX, BORDER_PX, targetWidth, height - BORDER_PX * 2)
  ctx.putImageData(inkContrast(ctx.getImageData(0, 0, width, height)), 0, 0)
  return canvas
}

/**
 * Ink channel (brightest of R, G, B: keeps black print, fades coloured security print), optionally flattened
 * against the local paper brightness, with a 2-98 % stretch.
 * @param {ImageData} imageData
 * @param {number} [paperRadius] 0 = no flattening
 * @returns {ImageData}
 */
function inkContrast(imageData, paperRadius = 0) {
  const { data, width, height } = imageData
  const plane = inkPlane(data, width, height)
  const ink = (paperRadius > 0 ? flattenBackground(plane, paperRadius) : plane).data
  const { low, high } = clipRange(ink, CONTRAST_CLIP)
  const range = Math.max(1, high - low)
  const out = new ImageData(width, height)
  for (let i = 0; i < ink.length; i += 1) {
    const value = ((ink[i] - low) * 255) / range
    out.data[i * 4] = value
    out.data[i * 4 + 1] = value
    out.data[i * 4 + 2] = value
    out.data[i * 4 + 3] = 255
  }
  return out
}
