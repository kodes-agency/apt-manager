// A short, symmetric Wiener filter for slight defocus. Work in camera pixels
// before enlarging the strip. Regularisation limits amplification of noise.
import { inkPlane } from './morph'
import type { Plane } from './morph'

const RADIUS = 8
const SAMPLES = 64

export function restorationKernel(
  sigma: number,
  noise: number,
  liftPaper = false,
): Float64Array {
  const kernel = new Float64Array(RADIUS + 1)
  for (let j = 0; j < SAMPLES; j++) {
    const frequency = (Math.PI * (j + 0.5)) / SAMPLES
    const response = Math.exp(-0.5 * frequency * frequency * sigma * sigma)
    const gain = (response * (1 + noise)) / (response * response + noise)
    for (let k = 0; k <= RADIUS; k++)
      kernel[k] += (Math.cos(frequency * k) * gain) / SAMPLES
  }
  // Normally preserve average brightness. For faint print, allow a
  // bounded lift so the paper clips to white before contrast stretching.
  const gain = 2 * kernel.reduce((a, b) => a + b, 0) - kernel[0]
  kernel[0] += (liftPaper ? Math.min(1.12, Math.max(1, gain)) : 1) - gain
  return kernel
}

function convolve(
  { width, height, data }: Plane,
  kernel: Float64Array,
  stride: number,
): Plane {
  const result = data.slice()
  for (let y = RADIUS; y < height - RADIUS; y++) {
    for (let x = RADIUS; x < width - RADIUS; x++) {
      const index = y * width + x
      let value = data[index] * kernel[0]
      for (let k = 1; k <= RADIUS; k++) {
        const step = stride * k
        value += kernel[k] * (data[index - step] + data[index + step])
      }
      result[index] = value
    }
  }
  return { data: result, width, height }
}

export function restoreStrokes(plane: Plane, kernel: Float64Array): Plane {
  return convolve(convolve(plane, kernel, 1), kernel, plane.width)
}

export function restoreImage(
  pixels: ImageData,
  kernel: Float64Array,
  green: boolean,
): void {
  const { data, width, height } = pixels
  const source = inkPlane(data, width, height)
  if (green)
    for (let i = 0; i < source.data.length; i++)
      source.data[i] = data[i * 4 + 1]
  const restored = restoreStrokes(source, kernel)
  for (let i = 0; i < restored.data.length; i++) {
    const value = restored.data[i]
    data[i * 4] = value
    data[i * 4 + 1] = value
    data[i * 4 + 2] = value
  }
}
