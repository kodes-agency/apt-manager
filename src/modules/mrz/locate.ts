// Pure MRZ localisation without OCR: find the 2-3 long, parallel, evenly spaced, equally long text lines of a
// machine-readable zone in a downscaled photo and return them as oriented bands (centre, angle, size).
// Pipeline: ink channel -> black-hat (dark strokes on light paper) -> horizontal gradient -> Otsu -> horizontal
// closing at a few widths -> connected components -> PCA line blobs -> chains of compatible lines -> scored bands.
import {
  blackhat,
  binarize,
  closeRows,
  inkPlane,
  labelComponents,
  otsuThreshold,
  rotatePlane,
  sobelXAbs,
  transpose,
} from './morph'
import type { Labelled, Mask, Plane } from './morph'
import type { LocatedBand } from './guide'

const DEG = Math.PI / 180
const MAX_TILT = 40 * DEG
// Second-chance scan for documents photographed diagonally: the straight scans cover ±40° around 0° and 90°.
const DIAGONALS = Object.freeze([45 * DEG, -45 * DEG])
const BLACKHAT_RADIUS = 5
// Horizontal closing widths (analysis pixels): small for small documents, larger for big or blurry ones.
const CLOSING_WIDTHS = Object.freeze([5, 9, 15])
const MIN_LINE_AREA = 40
const MIN_LINE_LENGTH = 30
const MIN_LINE_ASPECT = 6
const MAX_ANGLE_GAP = 4 * DEG
const PITCH_RANGE = Object.freeze({ min: 1.1, max: 3.2 })
const END_TOLERANCE = 0.12
const MAX_SPACING_SKEW = 0.3
const MAX_LINES = 3
const DUPLICATE_DISTANCE = 0.5
// An MRZ has at most three lines: a longer regular run is a block of ordinary text (a form, a page, a receipt).
const TEXT_BLOCK_PENALTY = 0.2
// A band this many characters long (or longer) gets the full aspect score.
const FULL_ASPECT_CHARS = 25
// Orientation hint: how far beyond the band to look for the document's other text, in character heights.
const SIDE_GAP = 0.5
const SIDE_DEPTH = 8
const SIDE_STEP = 2
const UPSIDE_DOWN_RATIO = 1.25
const HINTED_BANDS = 6
// Quiet zone added around a band before cropping, in character heights (plus a fraction of the length).
const MARGIN = Object.freeze({ along: 1.5, across: 0.8, alongFraction: 0.02 })

/** An oriented rectangle around candidate MRZ lines, in the coordinates of the analysed image (or the photo). */
export interface Band extends LocatedBand {
  readonly lineCount: number
  readonly pitch: number
  readonly score: number
  readonly upsideDown?: boolean
}

export interface RgbaImage {
  readonly data: Uint8ClampedArray | Uint8Array
  readonly width: number
  readonly height: number
}

/** A downscaled copy of the photo, and how many photo pixels one of its pixels stands for. */
export interface AnalysisLevel {
  readonly image: RgbaImage
  readonly toSource: number
}

export interface LocateOptions {
  readonly diagonal?: boolean
  readonly faint?: boolean
}

/** PCA ellipse of a connected component: centre, orientation (radians, -90..90°), length and thickness. */
interface Ellipse {
  readonly cx: number
  readonly cy: number
  readonly angle: number
  readonly length: number
  readonly thickness: number
  readonly area: number
}

/** A text-line blob: its ellipse and its extent along the orientation, measured from the centre. */
interface LineBlob extends Ellipse {
  readonly u0: number
  readonly u1: number
}

/** Where a blob sits in another blob's frame: across (v) and along (u0..u1). */
interface FramePosition {
  readonly v: number
  readonly u0: number
  readonly u1: number
}

interface Moments {
  readonly n: Float64Array
  readonly sx: Float64Array
  readonly sy: Float64Array
  readonly sxx: Float64Array
  readonly syy: Float64Array
  readonly sxy: Float64Array
}

/** Accumulate first and second moments per label. */
function momentsOf(labelled: Labelled): Moments {
  const { width, labels, count } = labelled
  const size = count + 1
  const moments: Moments = {
    n: new Float64Array(size),
    sx: new Float64Array(size),
    sy: new Float64Array(size),
    sxx: new Float64Array(size),
    syy: new Float64Array(size),
    sxy: new Float64Array(size),
  }
  const { n, sx, sy, sxx, syy, sxy } = moments
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i]
    if (!label) continue
    const x = i % width
    const y = (i - x) / width
    n[label] += 1
    sx[label] += x
    sy[label] += y
    sxx[label] += x * x
    syy[label] += y * y
    sxy[label] += x * y
  }
  return moments
}

/** PCA ellipse of one label: centre, orientation, length and thickness of the equivalent rectangle. */
function ellipseOf(moments: Moments, label: number): Ellipse {
  const { n, sx, sy, sxx, syy, sxy } = moments
  const area = n[label]
  const cx = sx[label] / area
  const cy = sy[label] / area
  const mxx = sxx[label] / area - cx * cx
  const myy = syy[label] / area - cy * cy
  const mxy = sxy[label] / area - cx * cy
  const half = (mxx + myy) / 2
  const spread = Math.sqrt(((mxx - myy) / 2) ** 2 + mxy ** 2)
  return {
    cx,
    cy,
    angle: 0.5 * Math.atan2(2 * mxy, mxx - myy),
    length: Math.sqrt(12 * (half + spread)),
    thickness: Math.sqrt(12 * Math.max(0, half - spread)),
    area,
  }
}

/** Is this ellipse long and flat enough, and close enough to horizontal, to be a line of text? */
function looksLikeLine(ellipse: Ellipse): boolean {
  return (
    ellipse.area >= MIN_LINE_AREA &&
    ellipse.length >= MIN_LINE_LENGTH &&
    ellipse.thickness > 0 &&
    ellipse.length / ellipse.thickness >= MIN_LINE_ASPECT &&
    Math.abs(ellipse.angle) <= MAX_TILT
  )
}

/** Line-shaped connected components of a labelled mask, with their exact extent along their own orientation. */
function lineBlobs(labelled: Labelled): LineBlob[] {
  const moments = momentsOf(labelled)
  const ellipses = Array.from({ length: labelled.count + 1 }, (_, label) =>
    label ? ellipseOf(moments, label) : null,
  )
  const keep = ellipses.map((ellipse) =>
    Boolean(ellipse && looksLikeLine(ellipse)),
  )
  const u0 = new Float64Array(labelled.count + 1).fill(Infinity)
  const u1 = new Float64Array(labelled.count + 1).fill(-Infinity)
  const { width, labels } = labelled
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i]
    const ellipse = ellipses[label]
    if (!keep[label] || !ellipse) continue
    const { cx, cy, angle } = ellipse
    const x = i % width
    const u =
      (x - cx) * Math.cos(angle) + ((i - x) / width - cy) * Math.sin(angle)
    if (u < u0[label]) u0[label] = u
    if (u > u1[label]) u1[label] = u
  }
  return ellipses.flatMap((ellipse, label) =>
    ellipse && keep[label]
      ? [{ ...ellipse, u0: u0[label], u1: u1[label] }]
      : [],
  )
}

/** Position of `blob` in the frame of `origin` (origin centre, origin orientation). */
function inFrameOf(origin: LineBlob, blob: LineBlob): FramePosition {
  const dx = blob.cx - origin.cx
  const dy = blob.cy - origin.cy
  const cos = Math.cos(origin.angle)
  const sin = Math.sin(origin.angle)
  const along = dx * cos + dy * sin
  return { v: -dx * sin + dy * cos, u0: along + blob.u0, u1: along + blob.u1 }
}

/** Could `other` be the next MRZ line under (or over) `origin`? Returns its frame position or null. */
function nextLine(origin: LineBlob, other: LineBlob): FramePosition | null {
  if (Math.abs(origin.angle - other.angle) > MAX_ANGLE_GAP) return null
  const placed = inFrameOf(origin, other)
  const span = Math.max(origin.u1 - origin.u0, placed.u1 - placed.u0)
  const thickness = (origin.thickness + other.thickness) / 2
  const pitch = Math.abs(placed.v)
  const endsMatch =
    Math.abs(placed.u0 - origin.u0) <= END_TOLERANCE * span &&
    Math.abs(placed.u1 - origin.u1) <= END_TOLERANCE * span
  const pitchFits =
    pitch >= PITCH_RANGE.min * thickness && pitch <= PITCH_RANGE.max * thickness
  return endsMatch && pitchFits ? placed : null
}

/** Is `other` the next line below `origin` (in the origin's frame)? */
function isNextBelow(origin: LineBlob, other: LineBlob): boolean {
  const placed = nextLine(origin, other)
  return placed !== null && placed.v > 0
}

/** Is the second gap of a three-line chain about as wide as the first? */
function evenlySpaced(
  first: LineBlob,
  second: LineBlob,
  third: LineBlob,
): boolean {
  const gapA = inFrameOf(first, second).v
  const gapB = inFrameOf(first, third).v - gapA
  return Math.abs(gapA - gapB) <= MAX_SPACING_SKEW * Math.max(gapA, gapB)
}

/** Chains of two or three lines, each the next one down (in the previous line's frame), from every line. */
function chainsFrom(blobs: readonly LineBlob[]): LineBlob[][] {
  const pairs = blobs.flatMap((first) =>
    blobs
      .filter((second) => second !== first && isNextBelow(first, second))
      .map((second) => [first, second] as const),
  )
  const triples = pairs.flatMap(([first, second]) =>
    blobs
      .filter(
        (third) =>
          third !== first &&
          third !== second &&
          isNextBelow(second, third) &&
          evenlySpaced(first, second, third),
      )
      .map((third) => [first, second, third]),
  )
  return [...pairs.map((pair) => [...pair]), ...triples]
}

/** A line that continues the chain's spacing one step beyond `edge` (direction 1 = below, -1 = above). */
function continuation(
  edge: LineBlob,
  pitch: number,
  direction: number,
  blobs: readonly LineBlob[],
): LineBlob | undefined {
  return blobs.find((blob) => {
    const placed = blob !== edge ? nextLine(edge, blob) : null
    return (
      placed !== null &&
      Math.sign(placed.v) === direction &&
      Math.abs(Math.abs(placed.v) - pitch) <= MAX_SPACING_SKEW * pitch
    )
  })
}

/** How many more evenly spaced lines follow `edge` in `direction`, up to `budget`. */
function runBeyond(
  edge: LineBlob,
  pitch: number,
  direction: number,
  blobs: readonly LineBlob[],
  budget: number,
): number {
  if (budget <= 0) return 0
  const next = continuation(edge, pitch, direction, blobs)
  return next ? 1 + runBeyond(next, pitch, direction, blobs, budget - 1) : 0
}

/** Lines in the regular run that contains the chain, counted up to one more than an MRZ can have. */
function runLength(
  chain: readonly LineBlob[],
  blobs: readonly LineBlob[],
): number {
  const first = chain[0]
  const last = chain[chain.length - 1]
  const pitch = inFrameOf(first, last).v / (chain.length - 1)
  const budget = MAX_LINES + 1 - chain.length
  const above = runBeyond(first, pitch, -1, blobs, budget)
  return chain.length + above + runBeyond(last, pitch, 1, blobs, budget - above)
}

/**
 * Oriented band around a chain of lines, with a score that rewards long, equal, well-aligned lines and
 * penalises chains that are part of a longer block of text.
 */
function bandOf(chain: readonly LineBlob[], blobs: readonly LineBlob[]): Band {
  const origin = chain[0]
  const placed = chain.map((blob) => inFrameOf(origin, blob))
  const totalLength = chain.reduce((acc, blob) => acc + (blob.u1 - blob.u0), 0)
  const angle =
    chain.reduce((acc, blob) => acc + blob.angle * (blob.u1 - blob.u0), 0) /
    totalLength
  const charHeight =
    chain.reduce((acc, blob) => acc + blob.thickness, 0) / chain.length
  const u0 = Math.min(...placed.map((p) => p.u0))
  const u1 = Math.max(...placed.map((p) => p.u1))
  const v0 = placed[0].v - charHeight / 2
  const v1 = placed[placed.length - 1].v + charHeight / 2
  const lengths = chain.map((blob) => blob.u1 - blob.u0)
  const equality = Math.min(...lengths) / Math.max(...lengths)
  const aspect = Math.min(1, (u1 - u0) / charHeight / FULL_ASPECT_CHARS)
  const midU = (u0 + u1) / 2
  const midV = (v0 + v1) / 2
  const cos = Math.cos(origin.angle)
  const sin = Math.sin(origin.angle)
  const textBlock = runLength(chain, blobs) > MAX_LINES
  return {
    cx: origin.cx + midU * cos - midV * sin,
    cy: origin.cy + midU * sin + midV * cos,
    angle,
    length: u1 - u0,
    height: v1 - v0,
    lineCount: chain.length,
    charHeight,
    pitch: (placed[placed.length - 1].v - placed[0].v) / (chain.length - 1),
    score:
      totalLength *
      equality ** 2 *
      aspect *
      (textBlock ? TEXT_BLOCK_PENALTY : 1),
  }
}

/** Do two bands cover the same lines (centres closer than half a band)? */
function sameBand(a: Band, b: Band): boolean {
  const distance = Math.hypot(a.cx - b.cx, a.cy - b.cy)
  return (
    distance <
    DUPLICATE_DISTANCE * Math.min(a.height, b.height) +
      DUPLICATE_DISTANCE * a.charHeight
  )
}

/** Best band first; drop lower-scoring bands that sit on top of a better one. */
function rankBands<T extends Band>(bands: readonly T[]): T[] {
  return [...bands]
    .sort((a, b) => b.score - a.score)
    .reduce<T[]>(
      (kept, band) =>
        kept.some((other) => sameBand(other, band)) ? kept : [...kept, band],
      [],
    )
}

/** Bands of near-horizontal MRZ lines in a black-hat plane. */
function horizontalBands(strokes: Plane, faint = false): Band[] {
  const edges = faint ? strokes : sobelXAbs(strokes)
  // Soft edges sometimes merge two rows into one. Thresholding the ink
  // itself preserves the gap and avoids depending on a steep gradient.
  const threshold = otsuThreshold(edges)
  const mask = binarize(edges, faint ? Math.round(threshold * 1.2) : threshold)
  return CLOSING_WIDTHS.flatMap((size) => {
    const blobs = lineBlobs(labelComponents(closeRows(mask, size)))
    return chainsFrom(blobs).map((chain) => bandOf(chain, blobs))
  })
}

/** A band found in the transposed plane, mapped back: swap x and y, mirror the direction. */
function untransposed(band: Band): Band {
  return { ...band, cx: band.cy, cy: band.cx, angle: Math.PI / 2 - band.angle }
}

/** Share of `mask` pixels set in a strip beside the band: v from `near` to `far` (negative = above). */
function strokeShare(
  mask: Mask,
  band: Band,
  near: number,
  far: number,
): number {
  const cos = Math.cos(band.angle)
  const sin = Math.sin(band.angle)
  let hits = 0
  let samples = 0
  for (let v = Math.min(near, far); v <= Math.max(near, far); v += SIDE_STEP) {
    for (let u = -band.length / 2; u <= band.length / 2; u += SIDE_STEP) {
      const x = Math.round(band.cx + u * cos - v * sin)
      const y = Math.round(band.cy + u * sin + v * cos)
      if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) continue
      samples += 1
      hits += mask.data[y * mask.width + x]
    }
  }
  return samples ? hits / samples : 0
}

/**
 * The MRZ sits at the bottom of the document, so the side with more print is "up". Marks bands whose other text
 * lies below them (in the band's own frame) as probably upside down.
 */
function withOrientationHint(band: Band, mask: Mask): Band {
  const edge = band.height / 2 + SIDE_GAP * band.charHeight
  const depth = edge + SIDE_DEPTH * band.charHeight
  const above = strokeShare(mask, band, -edge, -depth)
  const below = strokeShare(mask, band, edge, depth)
  return { ...band, upsideDown: below > above * UPSIDE_DOWN_RATIO }
}

/** Bands found in a plane rotated by `angle`, mapped back to the unrotated plane. */
function rotatedBands(strokes: Plane, angle: number): Band[] {
  const rotated = rotatePlane(strokes, angle)
  return horizontalBands(rotated.plane).map((band) => {
    const centre = rotated.toSource(band.cx, band.cy)
    return { ...band, cx: centre.x, cy: centre.y, angle: band.angle + angle }
  })
}

/**
 * Candidate MRZ bands, best first, in the coordinates of the given RGBA image (ideally ~1000 px on its long side).
 * The default scan finds lines tilted up to ±40° from horizontal or from vertical (a card photographed sideways);
 * `diagonal` scans the remaining angles around ±45° instead. The band angle says how to level a band, and
 * `upsideDown` hints which way up to read it first.
 */
export function locateMrz(
  image: RgbaImage,
  { diagonal = false, faint = false }: LocateOptions = {},
): Band[] {
  const strokes = blackhat(
    inkPlane(image.data, image.width, image.height),
    BLACKHAT_RADIUS,
    BLACKHAT_RADIUS,
  )
  const bands = diagonal
    ? DIAGONALS.flatMap((angle) => rotatedBands(strokes, angle))
    : [
        ...horizontalBands(strokes, faint),
        ...horizontalBands(transpose(strokes), faint).map(untransposed),
      ]
  const strokeMask = binarize(strokes, otsuThreshold(strokes))
  return rankBands(bands)
    .slice(0, HINTED_BANDS)
    .map((band) => withOrientationHint(band, strokeMask))
}

interface PhotoBand extends Band {
  /** The text itself, excluding the extra space for OCR. */
  readonly print: LocatedBand
}

/**
 * Map a band from analysis coordinates to photo coordinates (`toSource` photo pixels per analysis pixel) and add a
 * quiet-zone margin around the lines, so line ends cut short by the localisation are not lost.
 */
export function toPhotoBand(band: Band, toSource: number): PhotoBand {
  const length =
    band.length * (1 + 2 * MARGIN.alongFraction) +
    2 * MARGIN.along * band.charHeight
  const height = band.height + 2 * MARGIN.across * band.charHeight
  const print = {
    cx: band.cx * toSource,
    cy: band.cy * toSource,
    length: band.length * toSource,
    height: band.height * toSource,
    charHeight: band.charHeight * toSource,
    angle: band.angle,
  }
  return Object.freeze({
    ...band,
    ...print,
    print,
    length: length * toSource,
    height: height * toSource,
    pitch: band.pitch * toSource,
    score: band.score * toSource,
  })
}

/**
 * Locate the MRZ in several downscaled copies of one photo (a coarse copy suits a document that fills the frame,
 * a fine one a small document) and rank all bands together, in photo coordinates with quiet-zone margins.
 */
export function locateInPhoto(
  levels: readonly AnalysisLevel[],
  options: LocateOptions = {},
): PhotoBand[] {
  return rankBands(
    levels.flatMap(({ image, toSource }) =>
      locateMrz(image, options).map((band) => toPhotoBand(band, toSource)),
    ),
  )
}
