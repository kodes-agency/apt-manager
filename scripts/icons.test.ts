import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { THEME_COLOUR } from '#/shared/app-icons'
import { PROPERTY_BRAND } from '#/shared/brand'
import {
  ICON_FILES,
  MASKABLE_SAFE_RADIUS,
  brandColours,
  iconSvg,
  markBounds,
  oklchToHex,
  webManifest,
} from './icons'

const committed = (path: string) => readFileSync(path, 'utf8')

describe('oklchToHex', () => {
  test('converts the extremes and a known colour', () => {
    expect(oklchToHex('oklch(100% 0 0)')).toBe('#ffffff')
    expect(oklchToHex('oklch(0% 0 0)')).toBe('#000000')
    // CSS Color 4's own example: oklch(62.8% 0.2577 29.23) is sRGB red.
    expect(oklchToHex('oklch(62.8% 0.2577 29.23)')).toBe('#ff0000')
  })

  test('refuses anything but a plain oklch() colour', () => {
    expect(() => oklchToHex('#123456')).toThrow()
  })
})

describe('brandColours', () => {
  test('come from the design tokens', () => {
    const colours = brandColours()
    expect(colours.page).toBe(oklchToHex('oklch(95.9% 0.01 87)'))
    for (const colour of Object.values(colours)) {
      expect(colour).toMatch(/^#[0-9a-f]{6}$/)
    }
  })
})

describe('webManifest', () => {
  const manifest = webManifest()

  // Every guest address holds the guest's own token: a fixed start URL or scope would open a page without it, and a
  // fixed id would make a second stay's link "the same app" as the first.
  test('has no start_url, scope or id, so the phone opens the page that was added', () => {
    expect(manifest).not.toHaveProperty('start_url')
    expect(manifest).not.toHaveProperty('scope')
    expect(manifest).not.toHaveProperty('id')
  })

  test('names the property, opens standalone, in the brand colours', () => {
    expect(manifest).toMatchObject({
      name: PROPERTY_BRAND,
      short_name: PROPERTY_BRAND,
      display: 'standalone',
      background_color: brandColours().page,
      theme_color: brandColours().page,
    })
  })

  test('lists the 192 and 512 icons and a maskable 512', () => {
    expect(
      manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`),
    ).toEqual(['192x192 any', '512x512 any', '512x512 maskable'])
  })

  test('the theme colour the page head gives the browser bar is the manifest one', () => {
    expect(THEME_COLOUR).toBe(manifest.theme_color)
  })

  test('the committed manifest is what the script writes (run scripts/make-icons.ts after a brand change)', () => {
    expect(JSON.parse(committed('public/manifest.webmanifest'))).toEqual(
      manifest,
    )
  })
})

describe('the icons', () => {
  test('the maskable mark stays inside the safe circle', () => {
    const { left, top, right, bottom } = markBounds()
    const corners = [
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom],
    ]
    for (const [x, y] of corners) {
      expect(Math.hypot(x - 256, y - 256)).toBeLessThanOrEqual(
        MASKABLE_SAFE_RADIUS,
      )
    }
  })

  test('the committed SVG favicon is what the script writes', () => {
    expect(committed(`public${ICON_FILES.favicon}`)).toBe(iconSvg('favicon'))
  })

  test('the full-bleed shapes have no transparent corner; the others are rounded', () => {
    expect(iconSvg('maskable')).toContain('<rect width="512" height="512"')
    expect(iconSvg('maskable')).not.toContain('rx=')
    expect(iconSvg('any')).toContain('rx=')
  })
})
