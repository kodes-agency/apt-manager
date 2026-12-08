// Pure image-processing primitives on greyscale planes (no DOM): filters, thresholds, morphology, labelling.
// Each function returns a new array and never modifies its inputs. The loops write into typed arrays in place
// for speed; the behaviour matches the spike byte for byte, because the OCR crops depend on it.

/** A single-channel image, row-major. */
export interface Plane {
  readonly width: number
  readonly height: number
  readonly data: Float32Array
}

/** A binary image, row-major, 1 = on. */
export interface Mask {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/** Connected components of a mask: labels are 1..count, 0 = off. */
export interface Labelled {
  readonly width: number
  readonly height: number
  readonly labels: Int32Array
  readonly count: number
}

/**
 * "Ink" channel of an RGBA image: the brightest of R, G and B. Black MRZ ink stays dark while coloured
 * security printing (pink guilloches, red or blue stamps) turns pale.
 */
export function inkPlane(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Plane {
  const data = new Float32Array(width * height)
  for (let i = 0; i < data.length; i += 1) {
    const o = i * 4
    data[i] = Math.max(rgba[o], rgba[o + 1], rgba[o + 2])
  }
  return { width, height, data }
}

/**
 * Sliding max (takeMax) or min with the given radius along rows or columns, in constant time per pixel
 * (van Herk / Gil-Werman: running extremes within blocks of the window size, read from both ends).
 */
function slide1d(
  plane: Plane,
  radius: number,
  alongRows: boolean,
  takeMax: boolean,
): Plane {
  const { width, height, data } = plane
  const out = new Float32Array(data.length)
  const lineCount = alongRows ? height : width
  const lineLength = alongRows ? width : height
  const step = alongRows ? 1 : width
  const size = 2 * radius + 1
  const padded = new Float32Array(lineLength + 2 * radius).fill(
    takeMax ? -Infinity : Infinity,
  )
  const forward = new Float32Array(padded.length)
  const backward = new Float32Array(padded.length)
  const pick = (a: number, b: number): number =>
    takeMax ? (a > b ? a : b) : a < b ? a : b
  for (let line = 0; line < lineCount; line += 1) {
    const base = alongRows ? line * width : line
    for (let i = 0; i < lineLength; i += 1)
      padded[radius + i] = data[base + i * step]
    for (let k = 0; k < padded.length; k += 1) {
      forward[k] = k % size === 0 ? padded[k] : pick(forward[k - 1], padded[k])
    }
    for (let k = padded.length - 1; k >= 0; k -= 1) {
      backward[k] =
        k % size === size - 1 || k === padded.length - 1
          ? padded[k]
          : pick(backward[k + 1], padded[k])
    }
    for (let i = 0; i < lineLength; i += 1)
      out[base + i * step] = pick(backward[i], forward[i + 2 * radius])
  }
  return { width, height, data: out }
}

/** Greyscale dilation (max) over a (2rx+1) x (2ry+1) rectangle. */
export function maxFilter(plane: Plane, rx: number, ry: number): Plane {
  return slide1d(slide1d(plane, rx, true, true), ry, false, true)
}

/** Greyscale erosion (min) over a (2rx+1) x (2ry+1) rectangle. */
export function minFilter(plane: Plane, rx: number, ry: number): Plane {
  return slide1d(slide1d(plane, rx, true, false), ry, false, false)
}

/**
 * Black-hat transform (closing minus image): bright where thin dark strokes sit on a lighter background,
 * near zero on flat areas and on plain light/dark edges (such as the border of a card on a table).
 */
export function blackhat(plane: Plane, rx: number, ry: number): Plane {
  const closed = minFilter(maxFilter(plane, rx, ry), rx, ry)
  const data = new Float32Array(plane.data.length)
  for (let i = 0; i < data.length; i += 1)
    data[i] = closed.data[i] - plane.data[i]
  return { width: plane.width, height: plane.height, data }
}

/** Absolute horizontal Sobel gradient: strong on the vertical strokes of characters, zero on horizontal lines. */
export function sobelXAbs(plane: Plane): Plane {
  const { width, height, data } = plane
  const out = new Float32Array(data.length)
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x
      const right = data[i - width + 1] + 2 * data[i + 1] + data[i + width + 1]
      const left = data[i - width - 1] + 2 * data[i - 1] + data[i + width - 1]
      out[i] = Math.abs(right - left)
    }
  }
  return { width, height, data: out }
}

const HISTOGRAM_BINS = 256
// clipRange: a float's 32 bits, made unsigned-sortable, are ranked by their top and then their bottom 16 bits.
const RADIX_BINS = 1 << 16
const SIGN_BIT = 0x80000000

/** Otsu's threshold over the plane's value range. */
export function otsuThreshold(plane: Plane): number {
  const { data } = plane
  let min = Infinity
  let max = -Infinity
  for (const value of data) {
    if (value < min) min = value
    if (value > max) max = value
  }
  if (!(max > min)) return max
  const binWidth = (max - min) / HISTOGRAM_BINS
  const histogram = new Float64Array(HISTOGRAM_BINS)
  for (const value of data) {
    histogram[
      Math.min(HISTOGRAM_BINS - 1, Math.floor((value - min) / binWidth))
    ] += 1
  }
  return min + (otsuBin(histogram, data.length) + 1) * binWidth
}

/** The histogram bin that splits the values with the largest between-class variance. */
function otsuBin(histogram: Float64Array, total: number): number {
  const sumAll = histogram.reduce((acc, count, bin) => acc + count * bin, 0)
  let weightBelow = 0
  let sumBelow = 0
  let bestBin = 0
  let bestVariance = -1
  for (let bin = 0; bin < HISTOGRAM_BINS; bin += 1) {
    weightBelow += histogram[bin]
    sumBelow += histogram[bin] * bin
    const weightAbove = total - weightBelow
    if (weightBelow === 0 || weightAbove === 0) continue
    const meanBelow = sumBelow / weightBelow
    const meanAbove = (sumAll - sumBelow) / weightAbove
    const variance = weightBelow * weightAbove * (meanBelow - meanAbove) ** 2
    if (variance > bestVariance) {
      bestVariance = variance
      bestBin = bin
    }
  }
  return bestBin
}

/** A float's bit pattern as an unsigned key that sorts like the float (negatives flipped, positives offset). */
const sortKey = (bits: number): number =>
  (bits & SIGN_BIT ? ~bits : bits | SIGN_BIT) >>> 0
const bitsOfKey = (key: number): number =>
  (key & SIGN_BIT ? key & ~SIGN_BIT : ~key) >>> 0

/** The bin holding the element of 0-based `rank`, and how many elements lie in the bins before it. */
function binAtRank(
  histogram: Uint32Array,
  rank: number,
): { bin: number; before: number } {
  let before = 0
  for (let bin = 0; bin < histogram.length; bin += 1) {
    if (before + histogram[bin] > rank) return { bin, before }
    before += histogram[bin]
  }
  return {
    bin: histogram.length - 1,
    before: before - histogram[histogram.length - 1],
  }
}

/**
 * The values at the `clip` and `1 - clip` quantiles of `data` (not modified), exactly what sorted[floor(n * q)]
 * gives (the top rank kept inside the array), for a contrast stretch. A two-level radix histogram over the float
 * bit patterns replaces sorting the whole plane: three linear passes, and the very same values, so OCR crops do
 * not change. `clip` is the fraction cut off at each end, 0 ≤ clip < 0.5.
 */
export function clipRange(
  data: Float32Array,
  clip: number,
): { low: number; high: number } {
  if (data.length === 0) return { low: 0, high: 0 }
  const bits = new Uint32Array(data.buffer, data.byteOffset, data.length)
  const last = data.length - 1
  const ranks = [
    Math.min(last, Math.floor(data.length * clip)),
    Math.min(last, Math.floor(data.length * (1 - clip))),
  ] as const
  const top = new Uint32Array(RADIX_BINS)
  for (const pattern of bits) top[sortKey(pattern) >>> 16] += 1
  const tops = ranks.map((rank) => binAtRank(top, rank))
  const bottoms = [new Uint32Array(RADIX_BINS), new Uint32Array(RADIX_BINS)]
  const lowTop = tops[0].bin
  const highTop = tops[1].bin
  for (const pattern of bits) {
    const key = sortKey(pattern)
    if (key >>> 16 === lowTop) bottoms[0][key & 0xffff] += 1
    if (key >>> 16 === highTop) bottoms[1][key & 0xffff] += 1
  }
  const asFloat = new Float32Array(1)
  const asBits = new Uint32Array(asFloat.buffer)
  const [low, high] = ranks.map((rank, which) => {
    const { bin } = binAtRank(bottoms[which], rank - tops[which].before)
    asBits[0] = bitsOfKey(((tops[which].bin << 16) | bin) >>> 0)
    return asFloat[0]
  })
  return { low, high }
}

/** 1 where the value is above the threshold. */
export function binarize(plane: Plane, threshold: number): Mask {
  const data = new Uint8Array(plane.data.length)
  for (let i = 0; i < data.length; i += 1)
    data[i] = plane.data[i] > threshold ? 1 : 0
  return { width: plane.width, height: plane.height, data }
}

/** Binary dilation (grow) or erosion (not grow) along rows with a window of `size` pixels, via running sums. */
function runRows(mask: Mask, size: number, grow: boolean): Mask {
  const { width, height, data } = mask
  const out = new Uint8Array(data.length)
  const before = Math.floor((size - 1) / 2)
  const after = size - 1 - before
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    const prefix = new Int32Array(width + 1)
    for (let x = 0; x < width; x += 1) prefix[x + 1] = prefix[x] + data[row + x]
    for (let x = 0; x < width; x += 1) {
      const from = Math.max(0, x - before)
      const to = Math.min(width - 1, x + after)
      const on = prefix[to + 1] - prefix[from]
      out[row + x] = grow ? (on > 0 ? 1 : 0) : on === to - from + 1 ? 1 : 0
    }
  }
  return { width, height, data: out }
}

/** Horizontal closing: bridges gaps narrower than `size` pixels along each row (characters -> line blobs). */
export function closeRows(mask: Mask, size: number): Mask {
  return runRows(runRows(mask, size, true), size, false)
}

/** 8-connected component labelling. */
export function labelComponents(mask: Mask): Labelled {
  const { width, height, data } = mask
  const labels = new Int32Array(data.length)
  const stack = new Int32Array(data.length)
  let count = 0
  for (let start = 0; start < data.length; start += 1) {
    if (!data[start] || labels[start]) continue
    count += 1
    labels[start] = count
    let top = 0
    stack[top++] = start
    while (top > 0) {
      const index = stack[--top]
      const x = index % width
      const y = (index - x) / width
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          const next = ny * width + nx
          if (data[next] && !labels[next]) {
            labels[next] = count
            stack[top++] = next
          }
        }
      }
    }
  }
  return { width, height, labels, count }
}

/** Swap rows and columns, so vertical text becomes horizontal. */
export function transpose(plane: Plane): Plane {
  const { width, height, data } = plane
  const out = new Float32Array(data.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) out[x * height + y] = data[y * width + x]
  }
  return { width: height, height: width, data: out }
}

/**
 * Flat-field correction: divide by the local paper brightness (a closing larger than the characters), so shadows
 * and uneven light no longer change how dark the print looks. Paper becomes 255, ink keeps its relative darkness.
 * `radius` must be larger than half a character.
 */
export function flattenBackground(plane: Plane, radius: number): Plane {
  const paper = minFilter(maxFilter(plane, radius, radius), radius, radius)
  const data = new Float32Array(plane.data.length)
  for (let i = 0; i < data.length; i += 1)
    data[i] = (255 * plane.data[i]) / Math.max(1, paper.data[i])
  return { width: plane.width, height: plane.height, data }
}

export interface Point {
  readonly x: number
  readonly y: number
}

/**
 * Turn a plane by -angle radians (nearest neighbour) so that a direction at `angle` in the input becomes horizontal.
 * The result is just big enough to hold the input; uncovered pixels are 0. `toSource` maps a result point back.
 */
export function rotatePlane(
  plane: Plane,
  angle: number,
): { plane: Plane; toSource: (x: number, y: number) => Point } {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const width = Math.ceil(
    Math.abs(plane.width * cos) + Math.abs(plane.height * sin),
  )
  const height = Math.ceil(
    Math.abs(plane.width * sin) + Math.abs(plane.height * cos),
  )
  const toSource = (x: number, y: number): Point => {
    const dx = x - width / 2
    const dy = y - height / 2
    return {
      x: plane.width / 2 + dx * cos - dy * sin,
      y: plane.height / 2 + dx * sin + dy * cos,
    }
  }
  const data = new Float32Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = toSource(x, y)
      const sx = Math.round(source.x)
      const sy = Math.round(source.y)
      if (sx >= 0 && sy >= 0 && sx < plane.width && sy < plane.height)
        data[y * width + x] = plane.data[sy * plane.width + sx]
    }
  }
  return { plane: { width, height, data }, toSource }
}
