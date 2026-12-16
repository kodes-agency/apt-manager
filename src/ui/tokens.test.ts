// Every text or control colour pair in tokens.css meets WCAG 2.2 AA. The tokens are parsed from the CSS file, so
// changing a colour there is checked here without copying values.
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

const TOKENS = readFileSync(
  new URL('./styles/tokens.css', import.meta.url),
  'utf8',
)
const TEXT_AA = 4.5
const NON_TEXT_AA = 3 // control edges and the focus ring (WCAG 1.4.11)

const DECLARATION = /--([a-z0-9-]+):\s*([^;]+);/g
const OKLCH = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/
const VAR = /^var\(--([a-z0-9-]+)\)$/

function readTokens(css: string): ReadonlyMap<string, string> {
  return new Map(
    [...css.matchAll(DECLARATION)].map((match) => [match[1], match[2].trim()]),
  )
}

const GUEST = readFileSync(
  new URL('./styles/guest.css', import.meta.url),
  'utf8',
)

function paletteContrast(css: string) {
  const tokens = readTokens(css)

  function resolve(name: string, depth = 0): string {
    const value = tokens.get(name)
    if (value === undefined) throw new Error(`No token --${name}`)
    const reference = VAR.exec(value)
    if (reference?.[1] && depth < 5) return resolve(reference[1], depth + 1)
    return value
  }

  /** Relative luminance (WCAG) of an oklch() colour, through OKLab and linear sRGB. */
  function luminance(name: string): number {
    const match = OKLCH.exec(resolve(name))
    if (!match) throw new Error(`--${name} is not a plain oklch() colour`)
    const lightness = Number(match[1]) / 100
    const chroma = Number(match[2])
    const hue = (Number(match[3]) * Math.PI) / 180
    const a = chroma * Math.cos(hue)
    const b = chroma * Math.sin(hue)
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    const red = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
    const green = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
    const blue = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }

  function contrast(foreground: string, background: string): number {
    const [light, dark] = [luminance(foreground), luminance(background)].sort(
      (x, y) => y - x,
    )
    return (light + 0.05) / (dark + 0.05)
  }

  return contrast
}

const PAPERS = ['paper', 'paper-raised', 'paper-sunk'] as const

const TEXT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ...PAPERS.flatMap((paper) =>
    [
      'ink',
      'ink-soft',
      'ink-faint',
      'accent',
      'accent-strong',
      'ribbon-ink',
      'success',
      'warning',
      'danger',
      'info',
    ].map((ink) => [ink, paper] as const),
  ),
  ['ink-faint', 'paper-deep'],
  ['ink', 'accent-tint'],
  ['accent-strong', 'accent-tint'],
  ['on-accent', 'accent'],
  ['on-accent', 'accent-strong'],
  ['on-danger', 'danger'],
  ['on-danger', 'danger-strong'],
  ['success', 'success-tint'],
  ['warning', 'warning-tint'],
  ['danger', 'danger-tint'],
  ['info', 'info-tint'],
  ['ink', 'success-tint'],
  ['ink', 'warning-tint'],
  ['ink', 'danger-tint'],
  ['ink', 'info-tint'],
  ['accent', 'accent-tint'],
  ['on-keycard', 'keycard'],
  ['on-keycard-soft', 'keycard'],
  ['keycard-brass', 'keycard'],
  ['accent-strong', 'on-keycard'],
]

const NON_TEXT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ...PAPERS.map((paper) => ['paper-edge', paper] as const),
  ...PAPERS.map((paper) => ['focus-color', paper] as const),
  ['focus-color', 'accent-tint'],
  ['keycard-brass', 'keycard'], // the focus ring on the key card
]

describe.each([
  ['base', TOKENS],
  ['guest', TOKENS + GUEST],
])('%s colour pairs', (_, css) => {
  const contrast = paletteContrast(css)
  test.each(TEXT_PAIRS)('text --%s on --%s is at least 4.5:1', (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(TEXT_AA)
  })

  test.each(NON_TEXT_PAIRS)('--%s against --%s is at least 3:1', (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(NON_TEXT_AA)
  })

  test('the door code digits are at the highest contrast the palette has', () => {
    expect(contrast('on-keycard', 'keycard')).toBeGreaterThanOrEqual(12)
  })
})
