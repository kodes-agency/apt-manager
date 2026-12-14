// One shutter press, one image. All OCR passes use the same exposure.
// A repeated read on one photo never counts as independent guest name confirmation.
import { CLEAR_SHARPNESS, focusOf } from './focus'
import { GUIDE_LIMITS, mrzHint } from './guide'
import type { Hint } from './guide'
import { lookAtFrame, readBand, verificationCrops } from './live'
import { photoConsensus } from './name-votes'
import { recoverPassport } from './recover'
import type { FrameLook } from './live'
import { readMrz } from './reader'
import type { ParsedMrz } from './types'

const VERIFICATION_MS = 3500

export interface PhotoResult {
  readonly reading: ParsedMrz | null
  readonly hint: Hint | 'manualFailed'
}

export async function readPhoto(
  photo: HTMLCanvasElement,
  current: () => boolean,
): Promise<PhotoResult> {
  const look = lookAtFrame(photo)
  const votes: ParsedMrz[] = []
  const result = await readOriginal(photo, current, look, votes)
  const { band, geometry } = look
  if (
    result.reading ||
    !current() ||
    !band ||
    band.lineCount !== 2 ||
    geometry?.clipped ||
    // Bound the memory used by the native-resolution filter.
    photo.width * photo.height > 1_200_000 ||
    !photo.width ||
    band.charHeight > 22
  )
    return result
  const recovered = await recoverPassport(photo, band, current, votes)
  return recovered ? { reading: recovered, hint: 'read' } : result
}

async function readOriginal(
  photo: HTMLCanvasElement,
  current: () => boolean,
  look: FrameLook,
  votes: ParsedMrz[],
): Promise<PhotoResult> {
  const miss: PhotoResult = { reading: null, hint: 'manualFailed' }
  const { band, geometry, brightness, glare } = look
  if (!current()) return miss
  if (!band && brightness < GUIDE_LIMITS.darkBelow)
    return { reading: null, hint: 'dark' }
  const initial = await readMrz(photo, undefined, current)
  const first =
    initial?.valid && !initial.nameLineRepaired && initial.fields.lastName
      ? initial
      : null
  if (!current()) return miss
  if (band && !geometry?.clipped) {
    // Check small or soft print with different sharpening. A valid checksum
    // alone does not catch errors on the name line.
    if (first) votes.push(first)
    const started = performance.now()
    let soft = false
    for (const [index, plan] of verificationCrops(
      band.lineCount,
      band.charHeight,
    ).entries()) {
      // Spend the extra passes only on small print or a disputed reading.
      // Tiny blurred letters can produce the same wrong name at several
      // scales. Ask for a clearer photo instead of gathering more votes.
      if (index >= 2 && soft && band.lineCount === 2 && band.charHeight < 11)
        break
      if (index >= 2 && performance.now() - started > VERIFICATION_MS) break
      if (index >= 3 && !votes.length && band.charHeight >= 11) break
      const check = await readBand(photo, band, plan)
      soft ||= check.sharpness < CLEAR_SHARPNESS
      if (!current()) return miss
      const focus = focusOf(check.sharpness, band.charHeight, band.lineCount)
      if (focus.needsFocus) return { reading: null, hint: 'focus' }
      const other = check.reading
      if (other?.valid && !other.nameLineRepaired && other.fields.lastName) {
        votes.push(other)
        if (photoConsensus(votes)) {
          // Sharpening can invent a stroke. On clear print, require the
          // winning result to corroborate a valid original transcription.
          if (first && !soft && !photoConsensus([first, other])) return miss
          return { reading: other, hint: 'read' }
        }
      } else if (votes.length === 1 && band.charHeight >= 16 && !soft) break
    }
    if (votes.length > 1) return miss
    if (soft) return { reading: null, hint: 'focus' }
    const single = votes.at(0)
    if (single && band.charHeight >= 16)
      return { reading: single, hint: 'read' }
  } else if (first) return { reading: first, hint: 'read' }
  const hint = mrzHint({
    brightness,
    glare,
    band: geometry,
    lineCount: band?.lineCount,
    failedReads: GUIDE_LIMITS.failedReadsHint,
  })
  return { reading: null, hint: hint === 'find' ? 'manualFailed' : hint }
}
