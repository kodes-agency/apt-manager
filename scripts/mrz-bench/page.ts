// The benchmark's page: makes a "phone photo" of a specimen in a canvas and reads it with the app's own reader
// (src/modules/mrz/reader.ts, the manual-capture path of the scanner), the same OCR files and the same rules. It
// returns plain values; the scoring is in score.ts. Only specimen images pass through it.
import { readMrz } from '#/modules/mrz/reader'
import { scanResultOf } from '#/modules/mrz/scan-result'
import type { Reading } from './score'
import type { Variant } from './specimens'

/** Fixed, so the date-of-issue rules ("not in the future") give the same answer on every day. */
const TODAY = '2026-12-09'
const FRAME_WIDTH = 3024
const FRAME_HEIGHT = 4032
const JPEG_QUALITY = 0.75
const TABLE_COLOUR = '#8a6a4f'
const GRAIN_LINES = 400
const DEG_TO_RAD = Math.PI / 180

async function decode(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob)
}

/** The specimen on a table: warm colour with darker grain and unrelated text, rotated, blurred, as a JPEG. */
async function degraded(
  specimen: ImageBitmap,
  variant: Variant,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = FRAME_WIDTH
  canvas.height = FRAME_HEIGHT
  const ctx = canvas.getContext('2d')
  if (ctx === null) throw new Error('No 2D canvas context')
  ctx.fillStyle = TABLE_COLOUR
  ctx.fillRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT)
  for (let i = 0; i < GRAIN_LINES; i += 1) {
    ctx.fillStyle = `rgba(${40 + ((i * 37) % 60)},${30 + ((i * 17) % 40)},20,0.15)`
    ctx.fillRect(0, (i * 97) % FRAME_HEIGHT, FRAME_WIDTH, 3 + (i % 7))
  }
  ctx.fillStyle = 'rgba(20,20,20,0.6)'
  ctx.font = '60px sans-serif'
  ctx.fillText('RECEIPT 2026-11-22 TOTAL 45.80 EUR', 200, 300)
  const width = FRAME_WIDTH * variant.scale
  const height = (specimen.height / specimen.width) * width
  ctx.translate(
    FRAME_WIDTH / 2 + FRAME_WIDTH * (variant.offsetX ?? 0),
    FRAME_HEIGHT / 2 + FRAME_HEIGHT * (variant.offsetY ?? 0.05),
  )
  ctx.rotate(variant.angleDeg * DEG_TO_RAD)
  ctx.filter = `blur(${variant.blurPx}px) brightness(${variant.brightness ?? 1})`
  ctx.drawImage(specimen, -width / 2, -height / 2, width, height)
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
  )
  canvas.width = 0
  canvas.height = 0
  if (blob === null) throw new Error('Could not encode the photo')
  return blob
}

/** Read one specimen, as it is (`variant` null) or as a degraded photo. */
async function run(
  imageBase64: string,
  mime: string,
  variant: Variant | null,
): Promise<Reading | null> {
  const bytes = Uint8Array.from(atob(imageBase64), (char) => char.charCodeAt(0))
  const clean = await decode(new Blob([bytes], { type: mime }))
  const photo =
    variant === null ? clean : await decode(await degraded(clean, variant))
  const mrz = await readMrz(photo)
  if (mrz === null) return null
  const issue = scanResultOf(mrz, { today: TODAY, nameAgreed: true }).issueDate
  return {
    valid: mrz.valid,
    documentNumber: mrz.documentNumber,
    lastName: mrz.fields.lastName ?? null,
    issueStatus: issue.status,
    issueDates: issue.candidates.map((candidate) => candidate.date),
  }
}

declare global {
  interface Window {
    mrzBench: { run: typeof run }
  }
}
window.mrzBench = { run }
