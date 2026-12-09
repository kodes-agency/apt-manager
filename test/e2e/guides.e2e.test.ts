// The guidebook in Chromium against the production build: the owner makes a guide with each block type in the
// editor (a refused link included), previews it in English and Bulgarian and publishes it; the guest sees the
// "before check-in" guide from the first visit and the "after check-in" one only once checked in, reads Bulgarian
// with the English text where a translation is missing, copies a value, gets a safe new-tab link, finds the guide
// from the access page, and reads a guide opened once without a connection. Every page: no CSP violation, no console
// error, no sideways scroll at 320 and 1440 px, axe WCAG 2.2 AA. Screenshots go to UI_SCREENS_DIR when it is set.
import { mkdir } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import {
  addBlock,
  createGuide,
  publishGuide,
} from '#/modules/guides/index.server'
import type { CookieJar } from '../support/cookie-jar'
import {
  DOOR_CODE,
  clearGuestData,
  db,
  putSetting,
  seedGrant,
  seedStandardPoints,
  seedStay,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import '../support/locator-matchers'

const server = inject('server')
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WIDTHS = [320, 1440] as const
const HEIGHT = 900
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
/** Seeded by migration 0005. */
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const TAXI_NUMBER = '+359 2 91 863'
const WIFI_PASSWORD = 'sunny-balcony-42'
const MAPS_URL = 'https://maps.example.com/?q=42.6977,23.3219'
const AREA_SLUG = 'getting-here'
const NOTES_SLUG = 'wi-fi-and-house-notes'

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
  readonly status: number
}

let browser: Browser
let jar: CookieJar
let arriving: SeededStay
let staying: SeededStay

async function clearGuides(): Promise<void> {
  // Not "truncate … cascade": that would take the access points with it.
  await db.execute(sql`delete from guide`)
}

/** The apartment's "after check-in" guide, made through the module: only English, to show the fallback. */
async function seedHouseNotes(): Promise<string> {
  const made = await createGuide(db, {
    title: { en: 'Wi-Fi and house notes', bg: '' },
    category: 'apartment',
    apartmentId: A10_ID,
    visibility: 'after_check_in',
    sortOrder: 0,
  })
  if (!made.ok) throw new Error('the house notes guide was refused')
  const blocks = [
    {
      type: 'info_card',
      content: {
        label: { en: 'Wi-Fi password', bg: '' },
        value: WIFI_PASSWORD,
      },
    },
    {
      type: 'text',
      content: { body: { en: 'The heating switch is by the door.', bg: '' } },
    },
  ]
  for (const block of blocks) {
    const added = await addBlock(db, made.value.id, block)
    if (!added.ok) throw new Error('a house notes block was refused')
  }
  const published = await publishGuide(db, made.value.id, new Date())
  if (!published.ok) throw new Error('the house notes guide did not publish')
  return made.value.id
}

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.208')
  await clearGuestData()
  await clearGuides()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  const notesId = await seedHouseNotes()
  const { door } = await seedStandardPoints()
  await db.execute(
    sql`update access_point set guide_id = ${notesId} where id = ${door}`,
  )
  arriving = await seedStay({ arrivalIn: 3, departureIn: 5, checkedIn: false })
  staying = await seedStay({ arrivalIn: -1, departureIn: 2, checkedIn: true })
  await seedGrant({
    stayId: staying.stayId,
    accessPointId: door,
    pin: DOOR_CODE,
  })
})

afterAll(async () => {
  await browser.close()
  await clearGuides()
  await clearGuestData()
  await db.$client.end()
})

interface VisitOptions {
  readonly asOwner?: boolean
  readonly clipboard?: boolean
}

async function visit(
  path: string,
  width: number,
  options: VisitOptions = {},
): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    ...(options.clipboard
      ? { permissions: ['clipboard-read', 'clipboard-write'] }
      : {}),
  })
  if (options.asOwner) await addSessionCookies(context, server, jar)
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  const errors: Array<string> = []
  page.on('console', (message) => {
    // A 404 for a guide that is not open yet is the point of that test, not a page error.
    if (message.type() === 'error' && !/404/.test(message.text()))
      errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  const response = await page.goto(`${server.url}${path}`)
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return (
      main !== null &&
      Object.keys(main).some((key) => key.startsWith('__reactFiber$'))
    )
  })
  await page.evaluate(() => document.fonts.ready)
  return { page, context, errors, status: response?.status() ?? 0 }
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

/** Waits until no animation runs (a dialog's fade): axe would read the colours half-way. */
async function settled(page: Page): Promise<void> {
  // allSettled: an animation cancelled part-way (a transition interrupted by the next state) rejects `finished`.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((a) => a.finished)),
  )
}

async function expectClean({ page, errors }: Visit): Promise<void> {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0)
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  await settled(page)
  const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    axe.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
  expect(errors).toEqual([])
}

const guestPath = (stay: SeededStay, rest = '') => `/s/${stay.token}${rest}`

async function addBlockInEditor(
  page: Page,
  type: string,
  fields: ReadonlyArray<readonly [string, string]>,
): Promise<void> {
  await page.getByRole('button', { name: 'Add a block' }).click()
  const form = page.getByRole('form', { name: 'New block' })
  await form.getByLabel('Block type').selectOption({ label: type })
  for (const [label, value] of fields)
    await form.getByLabel(label, { exact: true }).fill(value)
  await form.getByRole('button', { name: 'Add block' }).click()
  await form.waitFor({ state: 'hidden' })
}

describe('the owner', () => {
  test('makes a guide with each block type, previews it in both languages and publishes it', async () => {
    const visitor = await visit('/admin/guides', 1440, { asOwner: true })
    const { page } = visitor
    await expect(
      page.getByRole('navigation').getByRole('link', { name: 'Guides' }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'New guide' }).click()
    const details = page.getByRole('form', { name: 'New guide' })
    await details.getByLabel('Title (English)').fill('Getting here')
    await details.getByLabel('Title (Bulgarian)').fill('Как да стигнете')
    await details.getByLabel('Category').selectOption({ label: 'Area' })
    await details
      .getByLabel('Guests see it')
      .selectOption({ label: 'Before check-in' })
    await details.getByRole('button', { name: 'Create guide' }).click()
    await page.waitForURL(/\/admin\/guides\/[0-9a-f-]{36}$/)
    await expect(
      page.getByRole('heading', { level: 1, name: /Getting here/ }),
    ).toBeVisible()

    await addBlockInEditor(page, 'Text', [
      ['Text (English)', 'From the airport take metro line M4 to Serdika.'],
      ['Text (Bulgarian)', 'От летището вземете метро M4 до Сердика.'],
    ])
    await addBlockInEditor(page, 'Steps', [
      ['Steps (English)', 'Leave the metro by exit 3\nWalk two blocks north'],
      ['Steps (Bulgarian)', 'Излезте от метрото през изход 3'],
    ])
    await addBlockInEditor(page, 'Checklist', [
      ['Items (English)', 'Keep the door code to hand\nCharge your phone'],
    ])
    await addBlockInEditor(page, 'Info card with a copy button', [
      ['Label (English)', 'Taxi number'],
      ['Label (Bulgarian)', 'Такси'],
      ['Value', TAXI_NUMBER],
    ])

    // A script address is refused on the field; the safe one is then saved.
    await page.getByRole('button', { name: 'Add a block' }).click()
    const form = page.getByRole('form', { name: 'New block' })
    await form.getByLabel('Block type').selectOption({ label: 'Link button' })
    await form.getByLabel('Label (English)').fill('Open in Maps')
    await form.getByLabel('Label (Bulgarian)').fill('Отвори в картите')
    await form.getByLabel('Address').fill('javascript:alert(1)')
    await form.getByRole('button', { name: 'Add block' }).click()
    await expect(
      form.getByText(/Use an address that starts with https:\/\//),
    ).toBeVisible()
    await form.getByLabel('Address').fill(MAPS_URL)
    await form.getByRole('button', { name: 'Add block' }).click()
    await form.waitFor({ state: 'hidden' })
    const blocks = page.locator('ol.guides-blocks > li')
    await blocks.nth(4).waitFor()
    expect(await blocks.count()).toBe(5)

    const preview = page.getByRole('region', { name: 'Preview' })
    await expect(
      preview.getByRole('heading', { level: 3, name: 'Getting here' }),
    ).toBeVisible()
    await preview.getByRole('button', { name: 'Български' }).click()
    await expect(
      preview.getByRole('heading', { level: 3, name: 'Как да стигнете' }),
    ).toBeVisible()
    // The checklist has no Bulgarian lines: the English ones stand in.
    await expect(preview.getByText('Charge your phone')).toBeVisible()

    await page.getByRole('button', { name: 'Publish' }).click()
    await expect(page.getByRole('button', { name: 'Unpublish' })).toBeVisible()
    await shot(page, 'editor-1440')
    await expectClean(visitor)
    const editorPath = new URL(page.url()).pathname
    await visitor.context.close()

    const narrow = await visit(editorPath, 320, { asOwner: true })
    await expect(
      narrow.page.getByRole('heading', { level: 1, name: /Getting here/ }),
    ).toBeVisible()
    await shot(narrow.page, 'editor-320')
    await expectClean(narrow)
    await narrow.context.close()

    const list = await visit('/admin/guides', 1440, { asOwner: true })
    await expect(
      list.page.getByRole('link', { name: 'Getting here' }),
    ).toBeVisible()
    await expect(
      list.page.getByRole('link', { name: 'Wi-Fi and house notes' }),
    ).toBeVisible()
    await shot(list.page, 'guides-list-1440')
    await expectClean(list)
    await list.context.close()
  })
})

describe('the guest before check-in', () => {
  test('sees the "before check-in" guide on the first visit and not the "after check-in" one', async () => {
    const visitor = await visit(guestPath(arriving), 1440)
    const shelf = visitor.page.getByRole('region', {
      name: 'Guides for your stay',
    })
    await expect(
      shelf.getByRole('link', { name: 'Getting here' }),
    ).toBeVisible()
    expect(
      await shelf.getByRole('link', { name: 'Wi-Fi and house notes' }).count(),
    ).toBe(0)
    await expectClean(visitor)
    await visitor.context.close()
  })

  test.each(WIDTHS)(
    'reads the guide at %i px: copy, a safe new-tab link, clean',
    async (width) => {
      const visitor = await visit(
        guestPath(arriving, `/guides/${AREA_SLUG}`),
        width,
        { clipboard: true },
      )
      const { page } = visitor
      expect(visitor.status).toBe(200)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Getting here' }),
      ).toBeVisible()
      await expect(page.getByText('Walk two blocks north')).toBeVisible()
      await page.getByRole('button', { name: 'Copy Taxi number' }).click()
      await expect(page.getByText('Copied')).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        TAXI_NUMBER,
      )
      const link = page.getByRole('link', { name: /Open in Maps/ })
      expect(await link.getAttribute('href')).toBe(MAPS_URL)
      expect(await link.getAttribute('target')).toBe('_blank')
      expect(await link.getAttribute('rel')).toBe('noopener noreferrer')
      await expect(page.getByText(/saved on your phone/i)).toBeVisible({
        timeout: 20_000,
      })
      await shot(page, `guest-guide-${width}`)
      await expectClean(visitor)
      await visitor.context.close()
    },
  )

  test('cannot open the "after check-in" guide yet', async () => {
    const visitor = await visit(
      guestPath(arriving, `/guides/${NOTES_SLUG}`),
      320,
    )
    expect(visitor.status).toBe(404)
    await expect(
      visitor.page.getByRole('heading', {
        level: 1,
        name: 'This guide is not available',
      }),
    ).toBeVisible()
    expect(await visitor.page.getByText(WIFI_PASSWORD).count()).toBe(0)
    await expectClean(visitor)
    await visitor.context.close()
  })
})

describe('the guest after check-in', () => {
  test('sees both guides and reads the house notes', async () => {
    const visitor = await visit(guestPath(staying), 1440)
    const shelf = visitor.page.getByRole('region', {
      name: 'Guides for your stay',
    })
    await expect(
      shelf.getByRole('link', { name: 'Getting here' }),
    ).toBeVisible()
    await shelf.getByRole('link', { name: 'Wi-Fi and house notes' }).click()
    await expect(
      visitor.page.getByRole('heading', {
        level: 1,
        name: 'Wi-Fi and house notes',
      }),
    ).toBeVisible()
    await expect(visitor.page.getByText(WIFI_PASSWORD)).toBeVisible()
    await expectClean(visitor)
    await visitor.context.close()
  })

  test('finds the guide linked to the door on the access page', async () => {
    const visitor = await visit(guestPath(staying, '/access'), 320)
    const link = visitor.page.getByRole('link', {
      name: 'Wi-Fi and house notes',
    })
    await expect(link).toBeVisible()
    expect(await link.getAttribute('href')).toContain(`/guides/${NOTES_SLUG}`)
    await expectClean(visitor)
    await visitor.context.close()
  })

  test.each(WIDTHS)(
    'reads Bulgarian with the English text where there is no translation at %i px',
    async (width) => {
      const home = await visit(`${guestPath(staying)}?lang=bg`, width)
      const shelf = home.page.getByRole('region', {
        name: 'Упътвания за престоя',
      })
      await expect(
        shelf.getByRole('link', { name: 'Как да стигнете' }),
      ).toBeVisible()
      const fallback = shelf.getByRole('link', {
        name: 'Wi-Fi and house notes',
      })
      await expect(fallback).toBeVisible()
      expect(await fallback.locator('[lang="en"]').count()).toBe(1)
      await shot(home.page, `guest-home-guides-bg-${width}`)
      await expectClean(home)
      await home.context.close()

      const guide = await visit(
        `${guestPath(staying, `/guides/${AREA_SLUG}`)}?lang=bg`,
        width,
      )
      await expect(
        guide.page.getByRole('heading', { level: 1, name: 'Как да стигнете' }),
      ).toBeVisible()
      await expect(
        guide.page.getByText('Излезте от метрото през изход 3'),
      ).toBeVisible()
      await expect(guide.page.getByText('Walk two blocks north')).toBeVisible()
      // The English fallback is marked as English for screen readers; the Bulgarian text and the page are not.
      expect(
        await guide.page
          .getByText('Walk two blocks north')
          .getAttribute('lang'),
      ).toBe('en')
      expect(
        await guide.page
          .getByText('Излезте от метрото през изход 3')
          .getAttribute('lang'),
      ).toBeNull()
      await expect(
        guide.page.getByRole('button', { name: 'Копирай: Такси' }),
      ).toBeVisible()
      await shot(guide.page, `guest-guide-bg-${width}`)
      await expectClean(guide)
      await guide.context.close()
    },
  )
})

// The browser reaches the server through a small proxy the test can close: no connection, as in airplane mode.
async function openConnection(): Promise<{
  readonly url: string
  readonly cut: () => void
}> {
  const proxy = createServer((incoming, outgoing) => {
    const upstream = request(
      new URL(incoming.url ?? '/', server.url),
      { method: incoming.method, headers: incoming.headers },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers)
        reply.pipe(outgoing)
      },
    )
    upstream.on('error', () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await new Promise<void>((resolve) => proxy.listen(0, 'localhost', resolve))
  const { port } = proxy.address() as AddressInfo
  return {
    url: `http://localhost:${port}`,
    cut: () => {
      proxy.close()
      proxy.closeAllConnections()
    },
  }
}

describe('without a connection', () => {
  test('a guide opened once still opens', async () => {
    const connection = await openConnection()
    const context = await browser.newContext({
      viewport: { width: 390, height: HEIGHT },
    })
    const page = await context.newPage()
    await page.goto(
      `${connection.url}${guestPath(staying, `/guides/${NOTES_SLUG}`)}`,
    )
    await expect(page.getByText(/saved on your phone/i)).toBeVisible({
      timeout: 20_000,
    })
    connection.cut()
    await page.reload()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Wi-Fi and house notes' }),
    ).toBeVisible()
    await expect(page.getByText(WIFI_PASSWORD)).toBeVisible()
    await context.close()
  })

  test('a guide saved on the phone is gone once the stay link is dead', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const connection = await openConnection()
    const context = await browser.newContext({
      viewport: { width: 390, height: HEIGHT },
    })
    const page = await context.newPage()
    const guidePath = guestPath(stay, `/guides/${NOTES_SLUG}`)
    const savedPaths = () =>
      page.evaluate(async () =>
        (await (await caches.open('pages')).keys()).map(
          (saved) => new URL(saved.url).pathname,
        ),
      )
    await page.goto(`${connection.url}${guidePath}`)
    await expect(page.getByText(/saved on your phone/i)).toBeVisible({
      timeout: 20_000,
    })
    expect(await savedPaths()).toContain(guidePath)

    await db.execute(
      sql`update guest_link set revoked_at = now(), revoke_reason = 'rotated' where stay_id = ${stay.stayId}`,
    )
    const home = await page.goto(`${connection.url}${guestPath(stay)}`)
    expect(home?.status()).toBe(404)
    await expect.poll(savedPaths).not.toContain(guidePath)
    connection.cut()
    await expect(page.goto(`${connection.url}${guidePath}`)).rejects.toThrow()
    await context.close()
  })
})
