// Pure image-processing primitives on greyscale planes (no DOM): filters, thresholds, morphology, labelling.
// Each function returns a new array and never modifies its inputs.

/**
 * A single-channel image, row-major.
 * @typedef {{ width: number, height: number, data: Float32Array }} Plane
 * A binary image, row-major, 1 = on.
 * @typedef {{ width: number, height: number, data: Uint8Array }} Mask
 */

/**
 * "Ink" channel of an RGBA image: the brightest of R, G and B. Black MRZ ink stays dark while coloured
 * security printing (pink guilloches, red or blue stamps) turns pale.
 * @param {Uint8ClampedArray | Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @returns {Plane}
 */
export function inkPlane(rgba, width, height) {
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
function slide1d(plane, radius, alongRows, takeMax) {
  const { width, height, data } = plane
  const out = new Float32Array(data.length)
  const lineCount = alongRows ? height : width
  const lineLength = alongRows ? width : height
  const step = alongRows ? 1 : width
  const size = 2 * radius + 1
  const padded = new Float32Array(lineLength + 2 * radius).fill(takeMax ? -Infinity : Infinity)
  const forward = new Float32Array(padded.length)
  const backward = new Float32Array(padded.length)
  const pick = (a, b) => (takeMax ? (a > b ? a : b) : a < b ? a : b)
  for (let line = 0; line < lineCount; line += 1) {
    const base = alongRows ? line * width : line
    for (let i = 0; i < lineLength; i += 1) padded[radius + i] = data[base + i * step]
    for (let k = 0; k < padded.length; k += 1) {
      forward[k] = k % size === 0 ? padded[k] : pick(forward[k - 1], padded[k])
    }
    for (let k = padded.length - 1; k >= 0; k -= 1) {
      backward[k] = k % size === size - 1 || k === padded.length - 1 ? padded[k] : pick(backward[k + 1], padded[k])
    }
    for (let i = 0; i < lineLength; i += 1) out[base + i * step] = pick(backward[i], forward[i + 2 * radius])
  }
  return { width, height, data: out }
}

/**
 * Greyscale dilation (max) over a (2rx+1) x (2ry+1) rectangle.
 * @param {Plane} plane
 * @param {number} rx
 * @param {number} ry
 * @returns {Plane}
 */
export function maxFilter(plane, rx, ry) {
  return slide1d(slide1d(plane, rx, true, true), ry, false, true)
}

/**
 * Greyscale erosion (min) over a (2rx+1) x (2ry+1) rectangle.
 * @param {Plane} plane
 * @param {number} rx
 * @param {number} ry
 * @returns {Plane}
 */
export function minFilter(plane, rx, ry) {
  return slide1d(slide1d(plane, rx, true, false), ry, false, false)
}

/**
 * Black-hat transform (closing minus image): bright where thin dark strokes sit on a lighter background,
 * near zero on flat areas and on plain light/dark edges (such as the border of a card on a table).
 * @param {Plane} plane
 * @param {number} rx
 * @param {number} ry
 * @returns {Plane}
 */
export function blackhat(plane, rx, ry) {
  const closed = minFilter(maxFilter(plane, rx, ry), rx, ry)
  const data = new Float32Array(plane.data.length)
  for (let i = 0; i < data.length; i += 1) data[i] = closed.data[i] - plane.data[i]
  return { width: plane.width, height: plane.height, data }
}

/**
 * Absolute horizontal Sobel gradient: strong on the vertical strokes of characters, zero on horizontal lines.
 * @param {Plane} plane
 * @returns {Plane}
 */
export function sobelXAbs(plane) {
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

/**
 * Otsu's threshold over the plane's value range.
 * @param {Plane} plane
 * @returns {number}
 */
export function otsuThreshold(plane) {
  const { data } = plane
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < data.length; i += 1) {
    if (data[i] < min) min = data[i]
    if (data[i] > max) max = data[i]
  }
  if (!(max > min)) return max
  const binWidth = (max - min) / HISTOGRAM_BINS
  const histogram = new Float64Array(HISTOGRAM_BINS)
  for (let i = 0; i < data.length; i += 1) {
    histogram[Math.min(HISTOGRAM_BINS - 1, Math.floor((data[i] - min) / binWidth))] += 1
  }
  const total = data.length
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
  return min + (bestBin + 1) * binWidth
}

/** A float's bit pattern as an unsigned key that sorts like the float (negatives flipped, positives offset). */
const sortKey = (bits) => (bits & SIGN_BIT ? ~bits : bits | SIGN_BIT) >>> 0
const bitsOfKey = (key) => (key & SIGN_BIT ? key & ~SIGN_BIT : ~key) >>> 0

/** The bin holding the element of 0-based `rank`, and how many elements lie in the bins before it. */
function binAtRank(histogram, rank) {
  let before = 0
  for (let bin = 0; bin < histogram.length; bin += 1) {
    if (before + histogram[bin] > rank) return { bin, before }
    before += histogram[bin]
  }
  return { bin: histogram.length - 1, before: before - histogram[histogram.length - 1] }
}

/**
 * The values at the `clip` and `1 - clip` quantiles of `data`, exactly what sorted[floor(n * q)] gives (the top
 * rank kept inside the array), for a contrast stretch. A two-level radix histogram over the float bit patterns
 * replaces sorting the whole plane: three linear passes, and the very same values, so OCR crops do not change.
 * @param {Float32Array} data not modified
 * @param {number} clip fraction cut off at each end, 0 ≤ clip < 0.5
 * @returns {{ low: number, high: number }}
 */
export function clipRange(data, clip) {
  if (data.length === 0) return { low: 0, high: 0 }
  const bits = new Uint32Array(data.buffer, data.byteOffset, data.length)
  const last = data.length - 1
  const ranks = [Math.min(last, Math.floor(data.length * clip)), Math.min(last, Math.floor(data.length * (1 - clip)))]
  const top = new Uint32Array(RADIX_BINS)
  for (let i = 0; i < bits.length; i += 1) top[sortKey(bits[i]) >>> 16] += 1
  const tops = ranks.map((rank) => binAtRank(top, rank))
  const bottoms = tops.map(() => new Uint32Array(RADIX_BINS))
  const [lowTop, highTop] = tops.map(({ bin }) => bin)
  for (let i = 0; i < bits.length; i += 1) {
    const key = sortKey(bits[i])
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

/**
 * @param {Plane} plane
 * @param {number} threshold
 * @returns {Mask} 1 where the value is above the threshold
 */
export function binarize(plane, threshold) {
  const data = new Uint8Array(plane.data.length)
  for (let i = 0; i < data.length; i += 1) data[i] = plane.data[i] > threshold ? 1 : 0
  return { width: plane.width, height: plane.height, data }
}

/** Binary dilation (grow = 1) or erosion (grow = 0) along rows with a window of `size` pixels, via running sums. */
function runRows(mask, size, grow) {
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
      out[row + x] = grow ? (on > 0 ? 1 : 0) : (on === to - from + 1 ? 1 : 0)
    }
  }
  return { width, height, data: out }
}

/**
 * Horizontal closing: bridges gaps narrower than `size` pixels along each row (characters -> line blobs).
 * @param {Mask} mask
 * @param {number} size
 * @returns {Mask}
 */
export function closeRows(mask, size) {
  return runRows(runRows(mask, size, 1), size, 0)
}

/**
 * 8-connected component labelling.
 * @param {Mask} mask
 * @returns {{ width: number, height: number, labels: Int32Array, count: number }} labels are 1..count, 0 = off
 */
export function labelComponents(mask) {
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

/**
 * Swap rows and columns, so vertical text becomes horizontal.
 * @param {Plane} plane
 * @returns {Plane}
 */
export function transpose(plane) {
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
 * @param {Plane} plane
 * @param {number} radius larger than half a character
 * @returns {Plane}
 */
export function flattenBackground(plane, radius) {
  const paper = minFilter(maxFilter(plane, radius, radius), radius, radius)
  const data = new Float32Array(plane.data.length)
  for (let i = 0; i < data.length; i += 1) data[i] = (255 * plane.data[i]) / Math.max(1, paper.data[i])
  return { width: plane.width, height: plane.height, data }
}

/**
 * Turn a plane by -angle radians (nearest neighbour) so that a direction at `angle` in the input becomes horizontal.
 * The result is just big enough to hold the input; uncovered pixels are 0. `toSource` maps a result point back.
 * @param {Plane} plane
 * @param {number} angle
 * @returns {{ plane: Plane, toSource: (x: number, y: number) => { x: number, y: number } }}
 */
export function rotatePlane(plane, angle) {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const width = Math.ceil(Math.abs(plane.width * cos) + Math.abs(plane.height * sin))
  const height = Math.ceil(Math.abs(plane.width * sin) + Math.abs(plane.height * cos))
  const toSource = (x, y) => {
    const dx = x - width / 2
    const dy = y - height / 2
    return { x: plane.width / 2 + dx * cos - dy * sin, y: plane.height / 2 + dx * sin + dy * cos }
  }
  const data = new Float32Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = toSource(x, y)
      const sx = Math.round(source.x)
      const sy = Math.round(source.y)
      if (sx >= 0 && sy >= 0 && sx < plane.width && sy < plane.height) data[y * width + x] = plane.data[sy * plane.width + sx]
    }
  }
  return { plane: { width, height, data }, toSource }
}
