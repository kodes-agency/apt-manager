// Pure guidance for the live scanner (no DOM): what a camera frame looks like (light, glare, where the code lines
// are), which hint to show the guest, and where the on-screen guide frame falls in the video.

/**
 * `darkBelow`: mean brightness (0-255) under which to ask for light. `glareAbove`: share of blown-out pixels that is
 * glare even before any code lines are found; `softGlare`: the share that explains reads failing. `minFill` and
 * `minReadFill`: share of the frame width the code lines should fill to show "ready", and to try reading at all.
 * `maxTiltDeg`: tilt from level above which the guest is asked to straighten. `clipTolerance`: how far (in character
 * heights) the located band may poke out of the frame before it counts as cut off. `failedReadsHint`: failed reads in
 * a row before the hint changes to explain them.
 */
export const GUIDE_LIMITS = Object.freeze({
  darkBelow: 55,
  glareAbove: 0.04,
  softGlare: 0.01,
  minFill: 0.5,
  minPageFill: 0.8,
  minReadFill: 0.3,
  maxTiltDeg: 12,
  clipTolerance: 0.5,
  failedReadsHint: 3,
})
const GLARE_LEVEL = 250
const RGBA_STRIDE = 4

export interface FrameStats {
  readonly brightness: number
  readonly glare: number
}
export interface BandGeometry {
  readonly fill: number
  readonly tiltDeg: number
  readonly clipped: boolean
}
/** Where the located code lines are, in frame pixels: centre, angle (radians), length, height, character height. */
export interface LocatedBand {
  readonly cx: number
  readonly cy: number
  readonly angle: number
  readonly length: number
  readonly height: number
  readonly charHeight: number
}
export type Hint =
  | 'dark'
  | 'glare'
  | 'find'
  | 'closer'
  | 'focus'
  | 'pageCloser'
  | 'further'
  | 'straighten'
  | 'steady'
  | 'read'
export interface Size {
  readonly width: number
  readonly height: number
}
export interface Rect extends Size {
  readonly x: number
  readonly y: number
}

/** Mean brightness (Rec. 601 luma) and the share of pixels blown out in every channel. */
export function frameStats({
  data,
}: {
  readonly data: ArrayLike<number>
}): FrameStats {
  const count = data.length / RGBA_STRIDE
  let sum = 0
  let blown = 0
  for (let i = 0; i < data.length; i += RGBA_STRIDE) {
    const r = data[i] ?? 0
    const g = data[i + 1] ?? 0
    const b = data[i + 2] ?? 0
    sum += (r * 299 + g * 587 + b * 114) / 1000
    if (r >= GLARE_LEVEL && g >= GLARE_LEVEL && b >= GLARE_LEVEL) blown += 1
  }
  return {
    brightness: count ? sum / count : 0,
    glare: count ? blown / count : 0,
  }
}

/**
 * How the located code lines sit in the frame: the share of the frame width they fill, their tilt from the nearest
 * horizontal (a band upside down reads as level: it is turned before reading), and whether they run out of the frame.
 */
export function bandGeometry(band: LocatedBand, frame: Size): BandGeometry {
  const degrees = ((((band.angle * 180) / Math.PI) % 180) + 180) % 180
  const cos = Math.abs(Math.cos(band.angle))
  const sin = Math.abs(Math.sin(band.angle))
  const halfWidth = (band.length * cos + band.height * sin) / 2
  const halfHeight = (band.length * sin + band.height * cos) / 2
  const slack = GUIDE_LIMITS.clipTolerance * band.charHeight
  const clipped =
    band.cx - halfWidth < -slack ||
    band.cx + halfWidth > frame.width + slack ||
    band.cy - halfHeight < -slack ||
    band.cy + halfHeight > frame.height + slack
  return {
    fill: band.length / frame.width,
    tiltDeg: degrees > 90 ? degrees - 180 : degrees,
    clipped,
  }
}

/** Is it worth an OCR pass? The code lines must be whole and big enough to read. */
export function isReadable(geometry: BandGeometry | null): boolean {
  return (
    geometry !== null &&
    !geometry.clipped &&
    geometry.fill >= GUIDE_LIMITS.minReadFill
  )
}

/** After several failed reads: glare is the likelier cause when there is some, else motion or focus. */
const failureHint = (glare: number): Hint =>
  glare >= GUIDE_LIMITS.softGlare ? 'glare' : 'steady'

/**
 * Could these be code lines the guest is aiming at the frame? Lines both cut off by the frame and steeply tilted are
 * more likely diagonal edges in the scene (a table edge, a gradient), so they count as nothing found.
 */
const isPlausible = (band: BandGeometry | null): band is BandGeometry =>
  band !== null &&
  !(band.clipped && Math.abs(band.tiltDeg) > GUIDE_LIMITS.maxTiltDeg)

/** The hint for a frame of the code-line side. */
export function mrzHint({
  brightness,
  glare,
  band,
  lineCount,
  failedReads,
}: FrameStats & {
  readonly band: BandGeometry | null
  readonly lineCount?: number | undefined
  readonly failedReads: number
}): Hint {
  if (!isPlausible(band)) {
    if (brightness < GUIDE_LIMITS.darkBelow) return 'dark'
    return glare > GUIDE_LIMITS.glareAbove ? 'glare' : 'find'
  }
  if (band.clipped) return 'further'
  if (band.fill < GUIDE_LIMITS.minFill) return 'closer'
  if (Math.abs(band.tiltDeg) > GUIDE_LIMITS.maxTiltDeg) return 'straighten'
  // Passport rows fit 44 characters across the frame. Leave room for
  // both ends, but ask for more pixels per character on a distant page.
  if (lineCount === 2 && band.fill < GUIDE_LIMITS.minPageFill)
    return 'pageCloser'
  return failedReads >= GUIDE_LIMITS.failedReadsHint
    ? failureHint(glare)
    : 'read'
}

/**
 * The video pixels under the on-screen guide frame, grown by `margin` (a share of the guide's size on each side) and
 * kept inside the video. The video is drawn with object-fit: cover, centred.
 */
export function guideToVideo(
  guide: {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
  },
  viewport: Size,
  video: Size,
  margin: number,
): Rect {
  const scale = Math.max(
    viewport.width / video.width,
    viewport.height / video.height,
  )
  const offsetX = (viewport.width - video.width * scale) / 2
  const offsetY = (viewport.height - video.height * scale) / 2
  const padX = guide.width * margin
  const padY = guide.height * margin
  const toVideoX = (x: number): number =>
    Math.min(video.width, Math.max(0, Math.round((x - offsetX) / scale)))
  const toVideoY = (y: number): number =>
    Math.min(video.height, Math.max(0, Math.round((y - offsetY) / scale)))
  const x = toVideoX(guide.left - padX)
  const y = toVideoY(guide.top - padY)
  return {
    x,
    y,
    width: toVideoX(guide.left + guide.width + padX) - x,
    height: toVideoY(guide.top + guide.height + padY) - y,
  }
}
