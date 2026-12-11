// The web app manifest and icons in Chromium against the production build (decision 166): a guest page links the
// manifest, the theme colour and the icons; the browser loads the manifest under the page's CSP, it parses and has no
// start_url, scope or id (every guest address holds the guest's own token); every icon answers 200 with its type; and
// the page shows no console error or CSP violation.
import { chromium } from 'playwright'
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { clearGuestData, db, seedStay } from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import { captureErrors, hydrated } from '../support/page-helpers'

const server = inject('server')

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

interface ManifestIcon {
  readonly src: string
  readonly sizes: string
  readonly type: string
  readonly purpose: string
}

let browser: Browser
let stay: SeededStay

beforeAll(async () => {
  browser = await chromium.launch()
  await clearGuestData()
  stay = await seedStay({ arrivalIn: 2, departureIn: 4, checkedIn: false })
})

afterAll(async () => {
  await browser.close()
  await clearGuestData()
  await db.$client.end()
})

async function openGuestPage() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  const errors = captureErrors(page)
  await page.goto(`${server.url}/s/${stay.token}`)
  await hydrated(page)
  return { page, context, errors }
}

describe('the web app manifest', () => {
  test('a guest page links it, the browser loads it under the page CSP, and it has no start_url, scope or id', async () => {
    const { page, context, errors } = await openGuestPage()
    expect(
      await page.locator('link[rel="manifest"]').getAttribute('href'),
    ).toBe('/manifest.webmanifest')
    expect(
      await page.locator('meta[name="theme-color"]').getAttribute('content'),
    ).toMatch(/^#[0-9a-f]{6}$/)

    // Chromium fetches the manifest only when asked (install checks); this asks, as the install menu would.
    const cdp = await context.newCDPSession(page)
    const loaded = await cdp.send('Page.getAppManifest', {})
    expect(loaded.errors).toEqual([])
    const manifest = JSON.parse(loaded.data ?? '') as Record<string, unknown>
    expect(manifest).toMatchObject({
      name: 'Elegance Expo',
      display: 'standalone',
    })
    expect(manifest).not.toHaveProperty('start_url')
    expect(manifest).not.toHaveProperty('scope')
    expect(manifest).not.toHaveProperty('id')

    expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
    expect(errors).toEqual([])
    await context.close()
  })

  test('it is served as a manifest, and every icon it or the page names answers 200 with its type', async () => {
    const response = await fetch(`${server.url}/manifest.webmanifest`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(
      /^application\/manifest\+json/,
    )
    const manifest = (await response.json()) as {
      icons: ReadonlyArray<ManifestIcon>
    }
    const named = [
      ...manifest.icons.map((icon) => ({ src: icon.src, type: icon.type })),
      { src: '/icons/favicon.svg', type: 'image/svg+xml' },
      { src: '/icons/favicon-32.png', type: 'image/png' },
      { src: '/icons/apple-touch-icon.png', type: 'image/png' },
    ]
    for (const icon of named) {
      const answer = await fetch(`${server.url}${icon.src}`)
      expect(answer.status, icon.src).toBe(200)
      expect(answer.headers.get('content-type'), icon.src).toMatch(
        new RegExp(`^${icon.type.replace('+', '\\+')}`),
      )
    }
  })

  test('the page head links the favicons and the apple-touch icon', async () => {
    const { page, context } = await openGuestPage()
    const links = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'link[rel~="icon"], link[rel="apple-touch-icon"]',
        ),
      ].map(
        (link) => `${link.getAttribute('rel')} ${link.getAttribute('href')}`,
      ),
    )
    expect(links).toEqual([
      'icon /icons/favicon.svg',
      'icon /icons/favicon-32.png',
      'apple-touch-icon /icons/apple-touch-icon.png',
    ])
    await context.close()
  })
})
