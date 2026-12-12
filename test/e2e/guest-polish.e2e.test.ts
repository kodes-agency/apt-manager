// Small guest-page details in Chromium against the production build:
// - the emergency number 112 next to the night contact (the access page before check-in and the "Code not working?"
//   dialog) and on the report page, as a tel: link, in English and Bulgarian, and in the copy saved for offline use;
// - data a browser's translation would mangle (the door code, phone numbers, the apartment's name) is marked
//   translate="no", and the pages themselves are not.
// Each page passes axe (WCAG 2.2 AA). Screenshots go to UI_SCREENS_DIR/guest-polish when UI_SCREENS_DIR is set.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import {
  DOOR_CODE,
  NIGHT_PHONE,
  clearGuestData,
  db,
  putSetting,
  seedGrant,
  seedStandardPoints,
  seedStay,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import '../support/locator-matchers'
import { hydrated, settled } from '../support/page-helpers'

const server = inject('server')
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const SCREENS_DIR = process.env.UI_SCREENS_DIR
  ? join(process.env.UI_SCREENS_DIR, 'guest-polish')
  : undefined

let browser: Browser
let arrivalDay: SeededStay
let duringStay: SeededStay

beforeAll(async () => {
  browser = await chromium.launch()
  await clearGuestData()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  await putSetting('contact.emergency_phone', NIGHT_PHONE)
  const { door } = await seedStandardPoints()
  arrivalDay = await seedStay({
    arrivalIn: 0,
    departureIn: 2,
    checkedIn: false,
  })
  duringStay = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
  })
  await seedGrant({
    stayId: duringStay.stayId,
    accessPointId: door,
    pin: DOOR_CODE,
  })
})

afterAll(async () => {
  await browser.close()
  await clearGuestData()
  await db.$client.end()
})

const path = (stay: SeededStay, rest = '') => `/s/${stay.token}${rest}`

async function open(
  url: string,
  options: { readonly width?: number; readonly locale?: string } = {},
): Promise<{ readonly page: Page; readonly context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: options.width ?? 390, height: 900 },
    ...(options.locale
      ? {
          locale: options.locale,
          extraHTTPHeaders: { 'accept-language': options.locale },
        }
      : {}),
  })
  const page = await context.newPage()
  await page.goto(`${server.url}${url}`)
  await hydrated(page)
  return { page, context }
}

async function shot(page: Page, name: string): Promise<void> {
  if (SCREENS_DIR === undefined) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await settled(page)
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

async function expectAxeClean(page: Page): Promise<void> {
  await settled(page)
  const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(axe.violations.map((v) => v.id)).toEqual([])
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

/** The paths of everything the service worker saved. */
function savedEntries(page: Page): Promise<Array<string>> {
  return page.evaluate(async () => {
    const keys = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await (await caches.open(name)).keys()).map(
          (r) => new URL(r.url).pathname,
        ),
      ),
    )
    return keys.flat()
  })
}

describe('the emergency number 112', () => {
  test.each([320, 1440])(
    'shows under the night contact before check-in, as a secondary call link, at %i px',
    async (width) => {
      const { page, context } = await open(path(arrivalDay, '/access'), {
        width,
      })
      const host = page.getByRole('link', { name: 'Call the host' })
      const emergency = page.getByRole('link', { name: 'Call 112' })
      await expect(host).toBeVisible()
      await expect(emergency).toBeVisible()
      expect(await emergency.getAttribute('href')).toBe('tel:112')
      await expect(
        page.getByText('Emergency (police, fire, ambulance):'),
      ).toBeVisible()
      // The night contact stays the primary action; 112 is the secondary one, after it.
      expect(await host.getAttribute('class')).toContain('ui-button--primary')
      expect(await emergency.getAttribute('class')).toContain(
        'ui-button--secondary',
      )
      await expectAxeClean(page)
      await expectNoSidewaysScroll(page)
      await shot(page, `access-before-check-in-${width}`)
      await context.close()
    },
  )

  test('in Bulgarian too', async () => {
    const { page, context } = await open(
      `${path(arrivalDay, '/access')}?lang=bg`,
    )
    const emergency = page.getByRole('link', { name: 'Обадете се на 112' })
    await expect(emergency).toBeVisible()
    expect(await emergency.getAttribute('href')).toBe('tel:112')
    await expect(page.getByText(/Спешен случай/)).toBeVisible()
    await context.close()
  })

  test('with no night contact set, 112 still shows', async () => {
    await putSetting('contact.emergency_phone', null)
    try {
      const { page, context } = await open(path(arrivalDay, '/access'))
      await expect(page.getByRole('link', { name: 'Call 112' })).toBeVisible()
      expect(
        await page.getByRole('link', { name: 'Call the host' }).count(),
      ).toBe(0)
      await context.close()
    } finally {
      await putSetting('contact.emergency_phone', NIGHT_PHONE)
    }
  })

  test('is in the "Code not working?" dialog, under the night contact', async () => {
    const { page, context } = await open(path(duringStay, '/access'), {
      width: 320,
    })
    await page.getByRole('button', { name: 'Code not working?' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(NIGHT_PHONE)).toBeVisible()
    const emergency = dialog.getByRole('link', { name: 'Call 112' })
    await expect(emergency).toBeVisible()
    expect(await emergency.getAttribute('href')).toBe('tel:112')
    await expectAxeClean(page)
    await shot(page, 'access-code-not-working-320')
    await context.close()
  })

  test.each([320, 1440])('is on the report page at %i px', async (width) => {
    const { page, context } = await open(path(duringStay, '/report'), {
      width,
    })
    const emergency = page.getByRole('link', { name: 'Call 112' })
    await expect(emergency).toBeVisible()
    expect(await emergency.getAttribute('href')).toBe('tel:112')
    await expectAxeClean(page)
    await expectNoSidewaysScroll(page)
    await shot(page, `report-${width}`)
    await context.close()
  })

  test('shows without a connection, from the copy the phone saved', async () => {
    const { page, context } = await open(path(arrivalDay, '/access'))
    await expect
      .poll(() => savedEntries(page), { timeout: 20_000 })
      .toContain(path(arrivalDay, '/access'))
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('link', { name: 'Call 112' })).toBeVisible()
    await context.setOffline(false)
    await context.close()
  })
})

describe('browser translation', () => {
  test('leaves the door code, the phone numbers and the apartment name alone, and only those', async () => {
    const access = await open(path(duringStay, '/access'))
    const groups = access.page.locator('.ui-door-code__groups').first()
    await expect(groups).toBeVisible()
    expect(await groups.getAttribute('translate')).toBe('no')
    await access.page.getByRole('button', { name: 'Code not working?' }).click()
    const phone = access.page.getByRole('dialog').getByText(NIGHT_PHONE)
    expect(await phone.getAttribute('translate')).toBe('no')
    expect(
      await access.page
        .getByRole('dialog')
        .getByText('112', { exact: true })
        .getAttribute('translate'),
    ).toBe('no')
    // Not whole pages: the words around the data are still translated.
    const marked = await access.page
      .locator('[translate="no"]')
      .evaluateAll((elements) =>
        elements.map((element) => element.tagName.toLowerCase()),
      )
    expect(marked.length).toBeGreaterThan(0)
    expect(
      marked.filter((tag) => ['html', 'body', 'main', 'section'].includes(tag)),
    ).toEqual([])
    await access.context.close()

    const home = await open(path(duringStay))
    const name = home.page.locator('.ui-facts__value [translate="no"]')
    await expect(name).toBeVisible()
    expect(await name.count()).toBe(1)
    expect((await name.innerText()).trim()).not.toBe('')
    await home.context.close()
  })
})
