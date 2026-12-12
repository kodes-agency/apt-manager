// Empirical cutoffs on the normalised OCR crop. A smaller edge ratio
// means softer strokes. Short letters leave less room for small errors.
export const MIN_SHARPNESS = 0.012
export const CLEAR_SHARPNESS = 0.018

export function focusOf(
  sharpness: number,
  charHeight: number,
  lineCount: number,
) {
  const soft = sharpness < CLEAR_SHARPNESS && charHeight < 11
  const needsFocus =
    sharpness < MIN_SHARPNESS || (soft && lineCount === 2 && charHeight < 10.5)
  return { soft, needsFocus }
}

// Compare single-pixel edges with the contrast across a stroke. On a
// normalised crop this falls as strokes blur, even on bright paper.
export function strokeSharpness(
  { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>,
  charHeight: number,
): number {
  const step = Math.round(charHeight * 0.28)
  let edges = 0
  let contrast = 0
  // Skip the white crop border. The input is grey, before sharpening.
  for (let y = 20; y < height - 20; y += 2) {
    for (let x = 20; x < width - 20 - step; x += 2) {
      const i = (y * width + x) * 4
      const value = data[i] ?? 0
      edges += (value - (data[i + 4] ?? 0)) ** 2
      contrast += (value - (data[i + 4 * step] ?? 0)) ** 2
    }
  }
  return contrast ? (edges / contrast) * (charHeight / 36) ** 2 : 0
}
