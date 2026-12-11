// The app's icons and web app manifest, built from the brand (src/shared/brand.ts) and the Keycard design tokens
// (src/ui/styles/tokens.css): the key card's dark pine with a brass keyhole. Pure apart from reading the tokens file,
// so it is unit-tested; scripts/make-icons.ts renders the PNGs and writes the files.
//
// The manifest has no `start_url`, `scope` or `id` on purpose. Every guest address holds the guest's own token
// (/s/<token>/...), so any fixed start URL would open a page without it. With no `start_url` the Web App Manifest
// spec makes the start URL the address of the page that was added to the home screen, and both Android Chrome
// ("Install app" / "Add to Home screen") and iOS Safari ("Add to Home Screen") open that address, token included.
// The default scope is then that page's folder: /s/ for the home page, /s/<token>/ for the access page, where a tap
// on "Home" (/s/<token>) still opens inside the app, only with the browser's address bar shown. A fixed `id` would
// make a second stay's link the same app as the first one (the phone would open the old stay), so the id too comes
// from the page that was added. Decision 166.
import { readFileSync } from 'node:fs'
import { ICON_FILES } from '#/shared/app-icons'
import { PROPERTY_BRAND } from '#/shared/brand'

export { ICON_FILES }

const TOKENS_FILE = new URL('../src/ui/styles/tokens.css', import.meta.url)
const OKLCH = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/

/**
 * A maskable icon may be cut to any shape that keeps the circle of 40% of its width around the centre (the W3C
 * manifest's safe zone): 204.8 of 512.
 */
export const MASKABLE_SAFE_RADIUS = 0.4 * 512

/** sRGB hex of a plain `oklch(L% C H)` colour, through OKLab and linear sRGB (CSS Color 4). */
export function oklchToHex(css: string): string {
  const match = OKLCH.exec(css.trim())
  if (!match) throw new Error(`${css} is not a plain oklch() colour`)
  const lightness = Number(match[1]) / 100
  const chroma = Number(match[2])
  const hue = (Number(match[3]) * Math.PI) / 180
  const a = chroma * Math.cos(hue)
  const b = chroma * Math.sin(hue)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return `#${linear.map((channel) => byteHex(gammaEncode(channel))).join('')}`
}

function gammaEncode(channel: number): number {
  const c = Math.min(1, Math.max(0, channel))
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
}

const byteHex = (value: number) =>
  Math.round(value * 255)
    .toString(16)
    .padStart(2, '0')

function readToken(css: string, name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(css)
  if (!match?.[1]) throw new Error(`No token --${name} in tokens.css`)
  return match[1].replace(/\s+/g, ' ').trim()
}

export interface BrandColours {
  /** The limestone page: the splash screen and the browser bar, so both run into the page. */
  readonly page: string
  /** The key card that carries the door code: the icon's ground. */
  readonly card: string
  /** The brass on the key card: the keyhole. */
  readonly brass: string
  /** The key card's edge: the hairline frame of the rounded icons. */
  readonly edge: string
}

export function brandColours(): BrandColours {
  const css = readFileSync(TOKENS_FILE, 'utf8')
  return {
    page: oklchToHex(readToken(css, 'paper')),
    card: oklchToHex(readToken(css, 'keycard')),
    brass: oklchToHex(readToken(css, 'keycard-brass')),
    edge: oklchToHex(readToken(css, 'keycard-edge')),
  }
}

// The keyhole on a 512 grid: a round head over a stem that widens to the bottom, centred on the icon.
const HEAD = { cx: 256, cy: 210, r: 66 }
const STEM = { top: 250, bottom: 366, topHalf: 30, bottomHalf: 48 }

/** The box the keyhole fills, for the safe-zone check. */
export function markBounds(): {
  left: number
  top: number
  right: number
  bottom: number
} {
  const half = Math.max(HEAD.r, STEM.bottomHalf)
  return {
    left: HEAD.cx - half,
    right: HEAD.cx + half,
    top: HEAD.cy - HEAD.r,
    bottom: STEM.bottom,
  }
}

function keyhole(brass: string): string {
  const { cx } = HEAD
  const stem = [
    `M${cx - STEM.topHalf} ${STEM.top}`,
    `L${cx - STEM.bottomHalf} ${STEM.bottom - 8}`,
    `Q${cx - STEM.bottomHalf} ${STEM.bottom} ${cx - STEM.bottomHalf + 8} ${STEM.bottom}`,
    `L${cx + STEM.bottomHalf - 8} ${STEM.bottom}`,
    `Q${cx + STEM.bottomHalf} ${STEM.bottom} ${cx + STEM.bottomHalf} ${STEM.bottom - 8}`,
    `L${cx + STEM.topHalf} ${STEM.top}Z`,
  ].join('')
  return `<circle cx="${cx}" cy="${HEAD.cy}" r="${HEAD.r}" fill="${brass}"/><path d="${stem}" fill="${brass}"/>`
}

/**
 * - `any`: the rounded key card with a brass hairline frame (the 192 and 512 icons).
 * - `maskable`: full bleed, no frame, the keyhole inside the safe circle (Android's masks; the apple-touch icon, as
 *   iOS rounds the corners itself and shows transparency as black).
 * - `favicon`: the rounded card without the frame, which would blur at 16 and 32 pixels.
 */
export type IconShape = 'any' | 'maskable' | 'favicon'

export function iconSvg(shape: IconShape): string {
  const colours = brandColours()
  const ground =
    shape === 'maskable'
      ? `<rect width="512" height="512" fill="${colours.card}"/>`
      : `<rect width="512" height="512" rx="112" fill="${colours.card}"/>`
  const frame =
    shape === 'any'
      ? `<rect x="40" y="40" width="432" height="432" rx="80" fill="none" stroke="${colours.edge}" stroke-width="6"/>`
      : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${ground}${frame}${keyhole(colours.brass)}</svg>\n`
}

/** The PNGs to render: each file, its pixel size and the shape drawn. */
export const PNG_ICONS: ReadonlyArray<{
  readonly file: string
  readonly size: number
  readonly shape: IconShape
}> = [
  { file: ICON_FILES.favicon32, size: 32, shape: 'favicon' },
  { file: ICON_FILES.any192, size: 192, shape: 'any' },
  { file: ICON_FILES.any512, size: 512, shape: 'any' },
  { file: ICON_FILES.maskable512, size: 512, shape: 'maskable' },
  { file: ICON_FILES.appleTouch, size: 180, shape: 'maskable' },
]

export interface WebManifest {
  readonly name: string
  readonly short_name: string
  readonly display: 'standalone'
  readonly background_color: string
  readonly theme_color: string
  readonly icons: ReadonlyArray<{
    readonly src: string
    readonly sizes: string
    readonly type: 'image/png'
    readonly purpose: 'any' | 'maskable'
  }>
}

/** public/manifest.webmanifest. No start_url, scope or id: see the comment at the top. */
export function webManifest(): WebManifest {
  const colours = brandColours()
  const png = (src: string, size: number, purpose: 'any' | 'maskable') => ({
    src,
    sizes: `${size}x${size}`,
    type: 'image/png' as const,
    purpose,
  })
  return {
    name: PROPERTY_BRAND,
    short_name: PROPERTY_BRAND,
    display: 'standalone',
    background_color: colours.page,
    theme_color: colours.page,
    icons: [
      png(ICON_FILES.any192, 192, 'any'),
      png(ICON_FILES.any512, 512, 'any'),
      png(ICON_FILES.maskable512, 512, 'maskable'),
    ],
  }
}
