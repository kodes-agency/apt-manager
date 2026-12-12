// The benchmark's page: makes a "phone photo" of a specimen in a canvas and reads it with the app's own reader
// (src/modules/mrz/scanner-reads.ts, the same single-photo processing path), the same OCR files and the same rules. It
// returns plain values; the scoring is in score.ts. Only specimen images pass through it.
import { readPhoto } from '#/modules/mrz/scanner-reads'
import { scanResultOf } from '#/modules/mrz/scan-result'
import type { Reading } from './score'
import { takePhoto } from '#/modules/mrz/detail'
import { createScannerReader } from '#/modules/mrz/scanner-reader'
import { releaseCanvas } from '#/modules/mrz/image'
import type { LiveVariant, Variant } from './specimens'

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

/** Repeat one frame so that a lucky change of focus cannot hide a bad retry strategy. */
function simulatedFrame(
  image: ImageBitmap,
  variant: LiveVariant,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = variant.frameWidth
  canvas.height = canvas.width / variant.ratio
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D canvas context')
  ctx.fillStyle = '#594830'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(variant.angleDeg * DEG_TO_RAD)
  ctx.filter = `blur(${variant.blurPx}px)`
  const width = canvas.width * variant.scale
  const height = (width * image.height) / image.width
  ctx.drawImage(image, -width / 2, -height / 2, width, height)
  return canvas
}

async function capture(
  image: ImageBitmap,
  variant: LiveVariant | Variant | null,
) {
  const current = () => true
  if (variant && 'frameWidth' in variant) {
    const width = variant.stillWidth
    return takePhoto(
      simulatedFrame(image, variant),
      async () =>
        width ? simulatedFrame(image, { ...variant, frameWidth: width }) : null,
      current,
    )
  }
  const shot =
    variant === null ? image : await decode(await degraded(image, variant))
  const canvas = document.createElement('canvas')
  canvas.width = shot.width
  canvas.height = shot.height
  canvas.getContext('2d')?.drawImage(shot, 0, 0)
  if (shot !== image) shot.close()
  return canvas
}

/** Read one specimen, as it is (`variant` null) or as a degraded photo. */
async function run(
  imageBase64: string,
  mime: string,
  variant: Variant | LiveVariant | null,
  pageTop = 0,
): Promise<Reading | null> {
  const bytes = Uint8Array.from(atob(imageBase64), (char) => char.charCodeAt(0))
  const source = await decode(new Blob([bytes], { type: mime }))
  const clean = pageTop
    ? await createImageBitmap(
        source,
        0,
        pageTop,
        source.width,
        source.height - pageTop,
      )
    : source
  if (pageTop) source.close()
  const photo = await capture(clean, variant)
  clean.close()
  if (!photo) return null
  const reader = createScannerReader(() => undefined)
  await reader.prepare()
  const { reading: mrz } = await reader.guarded(readPhoto(photo, () => true))
  releaseCanvas(photo)
  if (mrz === null) return null
  const issue = scanResultOf(mrz, { today: TODAY, nameAgreed: false }).issueDate
  return {
    valid: mrz.valid,
    format: mrz.format,
    firstName: mrz.fields.firstName ?? null,
    birthDate: mrz.fields.birthDate ?? null,
    expirationDate: mrz.fields.expirationDate ?? null,
    nationality: mrz.fields.nationality ?? null,
    issuingState: mrz.fields.issuingState ?? null,
    documentCode: mrz.fields.documentCode ?? null,
    sex: mrz.fields.sex ?? null,
    personalNumber: mrz.fields.optional2 || mrz.fields.personalNumber || null,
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
