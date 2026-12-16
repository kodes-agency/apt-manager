// Real built pages with synthetic stays, pins and photos. Map providers are never contacted.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { chromium, webkit } from 'playwright'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, expect, inject, test } from 'vitest'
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
import { samplePhoto } from '../support/guide-photo'
import { A10_ID, A11_ID } from '../support/insert-stay'
import '../support/locator-matchers'
import { openConnection } from '../support/offline-connection'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import { captureErrors, hydrated, settled } from '../support/page-helpers'

const server = inject('server')
const screens = process.env.UI_SCREENS_DIR
const address = { en: 'Example Square, Sofia', bg: 'Примерен площад, София' }
const entrance = {
  en: 'Blue door next to the bakery',
  bg: 'Синята врата до пекарната',
}
const car = {
  en: 'Park in the courtyard. Walk back along the garden path.',
  bg: 'Паркирайте в двора. Върнете се по градинската алея.',
}
const taxi = { en: 'Ask for the bakery on the corner.', bg: '' }
const body = {
  en: 'Turn right out of the lift. The second door is yours.',
  bg: 'Завийте надясно след асансьора. Втората врата е Вашата.',
}
const details = {
  address,
  entrance,
  car,
  taxi,
  transit: {
    en: 'Take the south exit at the square.',
    bg: 'Използвайте южния изход към площада.',
  },
  airport: { en: 'Use the shuttle to the square.', bg: '' },
  pin: '1.25,-2.5',
  parkingPin: '3.25,4.75',
}
let jar: CookieJar
let browser: Browser
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

async function reset() {
  await clearGuestData()
  await db.execute(sql`delete from guide`)
  await db.execute(sql`delete from media where purpose='guide'`)
}

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.228')
})
beforeEach(async () => {
  await reset()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
})
afterAll(async () => {
  await browser.close()
  await reset()
  await db.$client.end()
})

async function inspect(page: Page, name: string) {
  await settled(page)
  // Playwright injects a temporary inline <style> to sync WebKit screenshots.
  // Keep the production CSP and console checks intact. Both browsers run axe.
  if (
    screens &&
    page.context().browser()?.browserType().name() === 'chromium'
  ) {
    await mkdir(screens, { recursive: true })
    await page.screenshot({
      path: join(screens, name + '.png'),
      fullPage: true,
    })
    // Capture the individual sections without the phone's fixed navigation over the text.
    const areas: Record<string, string> = {
      'arrival-admin-setup': '.arrival-setup',
      'arrival-home-390': '.arrival-card',
      'arrival-access-390': '.arrival-card',
      'arrival-guide-offline': '.guide',
    }
    const area = areas[name]
    const viewport = page.viewportSize()
    if (area && viewport) {
      await page.setViewportSize({ ...viewport, height: 1900 })
      await page
        .locator(area)
        .screenshot({ path: join(screens, name + '-detail.png') })
      await page.setViewportSize(viewport)
    }
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0)
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([])
}

async function newDraft(page: Page, label: string) {
  await page.goto(server.url + '/admin/guides')
  await hydrated(page)
  await page.locator('.arrival-setup summary').click()
  if (label === 'Building and parking')
    await inspect(page, 'arrival-admin-setup')
  await button(page, 'Create draft for ' + label).click()
  await page.waitForURL(/\/admin\/guides\/[0-9a-f-]{36}$/)
  await button(
    page,
    label === 'Building and parking'
      ? 'Add arrival details'
      : 'Add door directions',
  ).click()
  return page.getByRole('form', { name: 'New block' })
}

test('the owner can publish directions from the setup, preview both languages, then add a separate apartment draft', async () => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  })
  try {
    await addSessionCookies(context, server, jar)
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const errors = captureErrors(page)
    const form = await newDraft(page, 'Building and parking')
    for (const [field, value] of Object.entries(details)) {
      if (typeof value === 'string')
        await form.locator('[name="' + field + '"]').fill(value)
      else {
        await form.locator('[name="' + field + 'En"]').fill(value.en)
        await form.locator('[name="' + field + 'Bg"]').fill(value.bg)
      }
    }
    const pin = form.locator('[name=pin]')
    await pin.fill('91, 22')
    await form.getByRole('button', { name: 'Add block' }).click()
    await expect(
      form.getByText('Enter latitude, longitude in decimal degrees.'),
    ).toBeVisible()
    await pin.fill('1.25, -2.5')
    await inspect(page, 'arrival-admin-editor')
    await form.getByRole('button', { name: 'Add block' }).click()
    await form.waitFor({ state: 'hidden' })
    const preview = page.getByRole('region', { name: 'Preview' })
    await expect(preview.getByText(entrance.en)).toBeVisible()
    await preview.getByRole('button', { name: 'Български' }).click()
    await expect(preview.getByText(entrance.bg)).toBeVisible()
    await button(page, 'Edit block 1 (Arrival details)').click()
    expect(await page.locator('input[name=pin]').inputValue()).toBe(details.pin)
    expect(await page.locator('input[name=parkingPin]').inputValue()).toBe(
      details.parkingPin,
    )
    await button(page, 'Save block').click()
    await button(page, 'Publish').click()
    await expect(button(page, 'Unpublish')).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    const door = await newDraft(page, 'Apartment A10')
    await door.locator('[name=bodyEn]').fill(body.en)
    await door.locator('[name=bodyBg]').fill(body.bg)
    await inspect(page, 'arrival-admin-door')
    await door.getByRole('button', { name: 'Add block' }).click()
    await door.waitFor({ state: 'hidden' })
    await button(page, 'Publish').click()
    await expect(button(page, 'Unpublish')).toBeVisible()
    const stay = await seedStay({
      arrivalIn: 2,
      departureIn: 4,
      checkedIn: false,
    })
    await page.goto(server.url + '/s/' + stay.token)
    await hydrated(page)
    await expect(
      page.locator('.arrival-card').getByText(address.en),
    ).toBeVisible()
    expect(await page.content()).not.toContain(body.en)
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})

async function seedRoute() {
  const { door } = await seedStandardPoints()
  const stay = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
    channel: 'direct',
  })
  await seedGrant({ stayId: stay.stayId, accessPointId: door, pin: DOOR_CODE })
  for (const shared of [true, false]) {
    const guide = await createGuide(db, {
      title: shared
        ? { en: 'Directions and parking', bg: 'Упътване и паркиране' }
        : { en: 'Find A10', bg: 'Как да намерите A10' },
      category: 'entrance',
      apartmentId: shared ? null : A10_ID,
      visibility: shared ? 'before_check_in' : 'after_check_in',
      sortOrder: 0,
    })
    if (!guide.ok) throw Error('Could not create route')
    const { id } = guide.value
    const saved = await addBlock(
      db,
      id,
      shared
        ? { type: 'arrival', content: details }
        : { type: 'door', content: { body } },
    )
    expect(saved.ok).toBe(true)
    if (shared) {
      const upload = await fetch(server.url + '/api/guide-photos/' + id, {
        method: 'POST',
        headers: {
          'content-type': 'image/jpeg',
          origin: server.origin,
          cookie: jar.header(),
        },
        body: new Uint8Array(await samplePhoto()),
      })
      expect(upload.status).toBe(201)
      const photo = (await upload.json()) as { id: string }
      const step = await addBlock(db, id, {
        type: 'steps',
        content: {
          steps: [
            {
              text: { en: 'Walk through the arch.', bg: 'Минете под арката.' },
              mediaId: photo.id,
            },
          ],
        },
      })
      expect(step.ok).toBe(true)
    }
    expect((await publishGuide(db, id, new Date())).ok).toBe(true)
  }
  return '/s/' + stay.token
}

async function checkMap(page: Page, label: string, pin: string) {
  await button(page, label).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(pin)).toBeVisible()
  const coordinates = encodeURIComponent(pin)
  for (const [provider, url] of [
    [
      'Google Maps',
      'https://www.google.com/maps/search/?api=1&query=' + coordinates,
    ],
    ['Apple Maps', 'https://maps.apple.com/place?coordinate=' + coordinates],
  ]) {
    const link = dialog.getByRole('link', { name: new RegExp(provider) })
    expect(await link.getAttribute('href')).toBe(url)
    expect(await link.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(await link.getAttribute('rel')).toBe('noopener noreferrer')
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}

test('even before assignment a guest can copy the local address, choose a map and plan each route without receiving door details', async () => {
  await seedRoute()
  const pending = await seedStay({
    arrivalIn: 2,
    departureIn: 5,
    checkedIn: false,
    apartmentId: null,
    channel: 'booking',
  })
  const context = await browser.newContext({
    viewport: { width: 320, height: 820 },
  })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    const errors = captureErrors(page)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (text: string) => {
            document.body.dataset.copied = text
            return Promise.resolve()
          },
        },
      })
    })
    const response = await page.goto(
      server.url + '/s/' + pending.token + '?lang=en',
    )
    await hydrated(page)
    expect(Number(response?.headers()['x-arrival-until'])).toBeGreaterThan(
      Date.now(),
    )
    const card = page.locator('.arrival-card')
    await expect(card.getByText(address.en)).toBeVisible()
    await expect(card.getByText(address.bg)).toBeVisible()
    expect(await card.innerText()).not.toContain('Floor')
    expect(await page.content()).not.toContain(body.en)
    await inspect(page, 'arrival-home-320')
    await button(page, 'Copy address').click()
    await expect(button(page, 'Address copied')).toBeVisible()
    expect(await page.locator('body').getAttribute('data-copied')).toBe(
      address.bg,
    )
    await checkMap(page, 'Open in Maps', details.pin)
    await card.locator('.arrival-link').click()
    await hydrated(page)
    await expect(
      page.getByText(
        'Your floor and door will appear when your apartment is confirmed.',
      ),
    ).toBeVisible()
    await expect(
      page.getByText('Ask in the booking chat.', { exact: false }),
    ).toBeVisible()
    expect(await page.content()).not.toContain(body.en)
    await expect(page.getByText(car.en)).toBeVisible()
    await checkMap(page, 'Find parking', details.parkingPin)
    await inspect(page, 'arrival-directions-320')
    for (const [label, text] of [
      ['Taxi', taxi.en],
      ['Public transport', details.transit.en],
      ['From the airport', details.airport.en],
    ]) {
      await button(page, label).click()
      await expect(page.getByText(text)).toBeVisible()
      expect(await button(page, label).getAttribute('aria-pressed')).toBe(
        'true',
      )
      expect(await button(page, 'Find parking').count()).toBe(0)
    }
    await page.setViewportSize({ width: 1440, height: 960 })
    await inspect(page, 'arrival-directions-1440')
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})

test('WebKit at phone width shows the Bulgarian guide, English fallback, floor, final turn, direct help and the existing access code', async () => {
  const path = server.url + (await seedRoute())
  const safari = await webkit.launch()
  try {
    const context = await safari.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'bg-BG',
      isMobile: true,
      hasTouch: true,
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7500)
    const errors = captureErrors(page)
    await page.goto(path + '?lang=bg')
    await hydrated(page)
    const card = page.locator('.arrival-card')
    await expect(card.getByText('Как да стигнете')).toBeVisible()
    expect(await card.innerText()).toContain('Етаж 3')
    await inspect(page, 'arrival-home-bg')
    await card.locator('.arrival-link').click()
    await hydrated(page)
    await expect(page.getByText(car.bg)).toBeVisible()
    await expect(page.getByText(body.bg)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Пишете ни' })).toBeVisible()
    await inspect(page, 'arrival-directions-bg')
    await button(page, 'С такси').click()
    expect(await page.getByText(taxi.en).getAttribute('lang')).toBe('en')
    await page.locator('.arrival-help a[href*="/access"]').click()
    await hydrated(page)
    const digits = await page
      .locator('.ui-door-code__groups')
      .first()
      .innerText()
    expect(digits.replace(/\s+/g, '')).toBe(DOOR_CODE)
    await expect(card.getByText(body.bg)).toBeVisible()
    await inspect(page, 'arrival-access-bg')
    await card.locator('a[href*="/guides/find-a10"]').click()
    await hydrated(page)
    await expect(page.getByText(body.bg)).toBeVisible()
    expect(await page.locator('main').innerText()).toContain('Етаж 3')
    await inspect(page, 'arrival-door-bg')
    expect(errors).toEqual([])
  } finally {
    await safari.close()
  }
})

test('the first checked-in visit saves the directions, pin, steps, photos and door offline, and a past arrival deadline drops Home', async () => {
  const stay = await seedRoute()
  const connection = await openConnection(server)
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  })
  try {
    const path = connection.url + stay
    const page = await context.newPage()
    page.setDefaultTimeout(7500)
    await page.goto(path)
    await hydrated(page)
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => (await (await caches.open('stays')).keys()).length,
          ),
        { timeout: 10000 },
      )
      .toBe(1)
    await inspect(page, 'arrival-home-desktop')
    await page.setViewportSize({ width: 390, height: 844 })
    await inspect(page, 'arrival-home-390')
    connection.cut()
    const result = await page.goto(path + '/guides/directions-and-parking')
    expect(result?.fromServiceWorker()).toBe(true)
    await hydrated(page)
    await expect(page.getByText(car.en)).toBeVisible()
    await expect(page.getByText(body.en)).toBeVisible()
    await page
      .locator('figure img')
      .evaluate((img) => (img as HTMLImageElement).decode())
    await checkMap(page, 'Open in Maps', details.pin)
    await button(page, 'Taxi').click()
    await expect(page.getByText(taxi.en)).toBeVisible()
    await inspect(page, 'arrival-guide-offline')
    await page.locator('a[href*="/guides/find-a10"]').click()
    await hydrated(page)
    await expect(page.getByText(body.en)).toBeVisible()
    await page.goto(path + '/access')
    await hydrated(page)
    await expect(page.locator('.arrival-card').getByText(body.en)).toBeVisible()
    await inspect(page, 'arrival-access-390')
    const home = await page.goto(path)
    expect(home?.fromServiceWorker()).toBe(true)
    await hydrated(page)
    await page
      .locator('.arrival-card img')
      .evaluate((img) => (img as HTMLImageElement).decode())
    await page.evaluate(async (key) => {
      const cache = await caches.open('pages')
      const entry = await cache.match(key, { ignoreVary: true })
      if (!entry?.headers.has('x-arrival-until'))
        throw Error('Missing arrival deadline')
      const headers = new Headers(entry.headers)
      headers.set('x-arrival-until', '1')
      await cache.put(key, new Response(entry.body, { headers }))
    }, path)
    await expect(page.goto(path)).rejects.toThrow()
  } finally {
    connection.cut()
    await context.close()
  }
})

test('after a room change, opening Home replaces the old final turn in offline copies of the shared guide and Access', async () => {
  const stay = await seedRoute()
  const connection = await openConnection(server)
  const context = await browser.newContext()
  try {
    const path = connection.url + stay
    const page = await context.newPage()
    page.setDefaultTimeout(7500)
    await page.goto(path)
    await hydrated(page)
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => (await (await caches.open('stays')).keys()).length,
          ),
        { timeout: 10000 },
      )
      .toBe(1)
    await db.execute(
      sql`update stay set apartment_id=${A11_ID} where apartment_id=${A10_ID}`,
    )
    await page.reload()
    await hydrated(page)
    expect(await page.locator('.arrival-card').innerText()).toContain('A11')
    // An updated list certifies every copy is available even though the old door guide is gone.
    await expect
      .poll(
        () =>
          page.evaluate(async (key) => {
            const list = await (await caches.open('stays')).match(key)
            if (!list) return false
            return !(await list.text()).includes('find-a10')
          }, path),
        { timeout: 10000 },
      )
      .toBe(true)
    connection.cut()
    for (const suffix of ['/guides/directions-and-parking', '/access']) {
      const result = await page.goto(path + suffix)
      expect(result?.fromServiceWorker()).toBe(true)
      await hydrated(page)
      const content = await page.locator('main').innerText()
      expect(content).toContain('A11')
      expect(content).not.toContain(body.en)
      expect(content).not.toContain('A10')
    }
    await expect(page.goto(path + '/guides/find-a10')).rejects.toThrow()
  } finally {
    connection.cut()
    await context.close()
  }
})

test('a minimal guide hides empty modes, preserves a parking-only pin and stays readable at double text size', async () => {
  const stay = await seedStay({
    arrivalIn: 2,
    departureIn: 4,
    checkedIn: false,
  })
  const guide = await createGuide(db, {
    title: { en: 'Getting here', bg: 'Как да стигнете' },
    category: 'entrance',
    apartmentId: null,
    visibility: 'before_check_in',
    sortOrder: 0,
  })
  if (!guide.ok) throw Error('Could not create building guide')
  const empty = { en: '', bg: '' }
  const saved = await addBlock(db, guide.value.id, {
    type: 'arrival',
    content: {
      ...details,
      car: empty,
      taxi: empty,
      airport: empty,
      transit: empty,
      address: { en: '', bg: address.bg },
    },
  })
  expect(saved.ok).toBe(true)
  expect((await publishGuide(db, guide.value.id, new Date())).ok).toBe(true)
  const context = await browser.newContext({
    viewport: { width: 320, height: 820 },
    reducedMotion: 'reduce',
  })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(4500)
    const errors = captureErrors(page)
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', { value: undefined }),
    )
    for (const lang of ['en', 'bg']) {
      for (const [name, path] of [
        ['home', ''],
        ['guide', '/guides/getting-here'],
        ['access', '/access'],
      ]) {
        await page.goto(
          server.url + '/s/' + stay.token + path + '?lang=' + lang,
        )
        await hydrated(page)
        await page.evaluate(() =>
          document.documentElement.style.setProperty(
            'font-size',
            '200%',
            'important',
          ),
        )
        if (name === 'home') {
          await expect(page.getByText(address.bg)).toBeVisible()
          if (lang === 'en') {
            await button(page, 'Copy address').click()
            await expect(
              page.getByText('Press and hold the address to copy it.'),
            ).toBeVisible()
          }
        }
        if (name === 'guide') {
          expect(await page.locator('.arrival-modes').count()).toBe(0)
          expect(
            await page.locator('.arrival-address strong').getAttribute('lang'),
          ).toBe('bg')
          await checkMap(
            page,
            lang === 'en' ? 'Find parking' : 'Вижте паркинга',
            details.parkingPin,
          )
        }
        await inspect(page, 'arrival-large-' + name + '-' + lang)
      }
    }
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})
