// The guest shell, home and access pages (/s/<token>, /s/<token>/access) in Chromium against the production build:
// one generic page for every dead link, English and Bulgarian, the stages of the home page, the door code and its
// banner, "Code not working?" with the night contact (also from the saved copy without a connection), the lockbox
// fallback, no CSP violation, no sideways scroll at 320 and 1440 px and no WCAG 2.2 AA problem (axe). Set
// UI_SCREENS_DIR to save full-page screenshots there.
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
  DOOR_CODE,
  ENTRANCE_TEXT,
  LOCKBOX_CODE,
  NIGHT_PHONE,
  auditActions,
  clearGuestData,
  countOpenAlerts,
  db,
  inDays,
  putSetting,
  seedGrant,
  seedStandardPoints,
  seedStay,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import { sofiaWallTime } from '#/shared/sofia-time'
import '../support/locator-matchers'

const server = inject('server')
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WIDTHS = [320, 1440] as const
const HEIGHT = 900
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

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
let beforeArrival: SeededStay
let duringStay: SeededStay
let changedCode: SeededStay
let waiting: SeededStay
let held: SeededStay
let revoked: SeededStay
let doorPoint: string

beforeAll(async () => {
  browser = await chromium.launch()
  await clearGuestData()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  await putSetting('contact.emergency_phone', NIGHT_PHONE)
  ;({ door: doorPoint } = await seedStandardPoints())
  beforeArrival = await seedStay({
    arrivalIn: 3,
    departureIn: 5,
    checkedIn: false,
  })
  duringStay = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
  })
  await seedGrant({
    stayId: duringStay.stayId,
    accessPointId: doorPoint,
    pin: DOOR_CODE,
  })
  changedCode = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
  })
  const oldGrant = await seedGrant({
    stayId: changedCode.stayId,
    accessPointId: doorPoint,
    pin: '735192',
    status: 'revoked',
    firstShownAt: new Date(Date.now() - 3_600_000),
  })
  await seedGrant({
    stayId: changedCode.stayId,
    accessPointId: doorPoint,
    pin: '264817',
    replacesGrantId: oldGrant,
  })
  waiting = await seedStay({
    arrivalIn: 0,
    departureIn: 2,
    apartmentId: null,
    checkedIn: true,
  })
  held = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    status: 'cancelled',
    held: true,
  })
  revoked = await seedStay({ arrivalIn: 3, departureIn: 5, revoked: true })
})

afterAll(async () => {
  await browser.close()
  await clearGuestData()
  await db.$client.end()
})

interface VisitOptions {
  readonly acceptLanguage?: string
  /** Dialogs open without their fade, so axe never measures half-transparent text. */
  readonly reducedMotion?: 'reduce'
  /** The phone's clock starts here (Playwright's fake clock; time then runs on). */
  readonly clockAt?: Date
}

async function visit(
  path: string,
  width: number,
  options: VisitOptions = {},
): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    extraHTTPHeaders: options.acceptLanguage
      ? { 'accept-language': options.acceptLanguage }
      : {},
    ...(options.reducedMotion ? { reducedMotion: options.reducedMotion } : {}),
  })
  const page = await context.newPage()
  if (options.clockAt) await page.clock.install({ time: options.clockAt })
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
    // A 404 for a dead link is the point of those tests, not a page error.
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

async function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

async function expectClean(
  { page, errors }: Visit,
  options: { readonly overflow?: boolean } = {},
): Promise<void> {
  if (options.overflow !== false) expect(await sidewaysOverflow(page)).toBe(0)
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  expect(errors).toEqual([])
}

/** Waits until no animation runs (a dialog's fade): axe would read the colours half-way. */
async function settled(page: Page): Promise<void> {
  // allSettled: an animation cancelled part-way (a transition interrupted by the next state) rejects `finished`.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((a) => a.finished)),
  )
}

async function expectAxeClean(page: Page): Promise<void> {
  await settled(page)
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
}

const pageText = (page: Page) => page.locator('body').innerText()
const path = (stay: SeededStay, rest = '') => `/s/${stay.token}${rest}`

describe('a link that cannot open', () => {
  test('an unknown, a malformed and a replaced link show the same generic page and nothing else', async () => {
    const answers: Array<{ status: number; text: string; nav: number }> = []
    for (const address of [`/s/${'A'.repeat(43)}`, '/s/short', path(revoked)]) {
      const visitor = await visit(address, 1024)
      answers.push({
        status: visitor.status,
        text: await pageText(visitor.page),
        nav: await visitor.page.getByRole('link', { name: 'Access' }).count(),
      })
      await expectClean(visitor)
      await visitor.context.close()
    }
    expect(answers.map((a) => a.status)).toEqual([404, 404, 404])
    expect(new Set(answers.map((a) => a.text)).size).toBe(1)
    expect(answers[0]?.text).toContain('This page is not available')
    expect(answers.map((a) => a.nav)).toEqual([0, 0, 0])
  })

  test('the generic page in Bulgarian passes axe at 320 px', async () => {
    const visitor = await visit(`/s/short?lang=bg`, 320)
    expect(await pageText(visitor.page)).toContain(
      'Тази страница не е достъпна',
    )
    await shot(visitor.page, 's1-unavailable-bg-320')
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })
})

describe('the home page', () => {
  test.each(WIDTHS)(
    'before arrival at %i px: next step, directions, no code, clean',
    async (width) => {
      const visitor = await visit(path(beforeArrival), width)
      const { page } = visitor
      expect(visitor.status).toBe(200)
      expect(await page.locator('html').getAttribute('lang')).toBe('en-GB')
      await expect(
        page.getByRole('heading', { level: 1, name: /Welcome/ }),
      ).toBeVisible()
      await expect(
        page.getByRole('link', { name: 'Start check-in' }).first(),
      ).toBeVisible()
      expect(await pageText(page)).toContain(ENTRANCE_TEXT.en)
      const text = await pageText(page)
      // Decision 89: the guest who will not check in online is told of the other way in.
      expect(text).toContain('They can let you in another way.')
      expect(await page.title()).toBe('Your stay · Elegance Expo')
      expect(text).not.toContain(DOOR_CODE)
      expect(text).not.toContain(LOCKBOX_CODE)
      await shot(page, `s1-home-before-${width}`)
      await expectClean(visitor)
      await expectAxeClean(page)
      await visitor.context.close()
    },
  )

  test('navigation links go to the three pages, keep the chosen language and mark the current page', async () => {
    const visitor = await visit(path(beforeArrival, '?lang=bg'), 1024)
    const { page } = visitor
    expect(await page.locator('html').getAttribute('lang')).toBe('bg-BG')
    await expect(
      page.getByRole('heading', { level: 1, name: /Добре дошли/ }),
    ).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Вашият престой' })
    await expect(nav.getByRole('link', { name: 'Начало' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await nav.getByRole('link', { name: 'Достъп' }).click()
    await page.waitForURL(/\/access\?lang=bg$/)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Достъп' }),
    ).toBeVisible()
    // The tab follows a page change on the client too, in the guest's language.
    await expect.poll(() => page.title()).toBe('Достъп · Elegance Expo')
    await expect(
      page
        .getByRole('navigation', { name: 'Вашият престой' })
        .getByRole('link', { name: 'Достъп' }),
    ).toHaveAttribute('aria-current', 'page')
    await visitor.context.close()
  })

  test('the browser language picks Bulgarian, and the switch changes it', async () => {
    const visitor = await visit(path(beforeArrival), 1024, {
      acceptLanguage: 'bg-BG,bg;q=0.9,en;q=0.5',
    })
    const { page } = visitor
    expect(await page.locator('html').getAttribute('lang')).toBe('bg-BG')
    expect(await pageText(page)).toContain(ENTRANCE_TEXT.bg)
    await page.getByRole('link', { name: 'English' }).click()
    await page.waitForURL(/lang=en$/)
    expect(await page.locator('html').getAttribute('lang')).toBe('en-GB')
    expect(await pageText(page)).toContain(ENTRANCE_TEXT.en)
    await visitor.context.close()
  })

  test('during the stay: enjoy, and a link to the access page', async () => {
    const visitor = await visit(path(duringStay), 320)
    await expect(
      visitor.page.getByRole('heading', { name: 'Enjoy your stay' }),
    ).toBeVisible()
    await shot(visitor.page, 's1-home-during-320')
    await expectClean(visitor)
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })

  test('a stay without an apartment says it is confirming one; a held link shows only the notice', async () => {
    const waitingVisit = await visit(path(waiting), 320)
    await expect(
      waitingVisit.page.getByText('We are confirming your apartment').first(),
    ).toBeVisible()
    await shot(waitingVisit.page, 's1-home-waiting-320')
    await expectAxeClean(waitingVisit.page)
    await waitingVisit.context.close()

    const heldVisit = await visit(path(held), 320)
    await expect(
      heldVisit.page.getByText('This booking has changed'),
    ).toBeVisible()
    expect(await pageText(heldVisit.page)).not.toContain('Start check-in')
    await shot(heldVisit.page, 's1-home-held-320')
    await expectAxeClean(heldVisit.page)
    await heldVisit.context.close()
  })
})

describe('the house rules on the home page', () => {
  const HOME_RULES = {
    version: 3,
    text: {
      en: 'Smoking is not allowed inside.\n\nPlease leave the keys inside.',
      bg: 'Вътре не се пуши.\n\nМоля, оставете ключовете вътре.',
    },
    highlights: [
      {
        sign: 'smoking',
        kind: 'forbidden',
        title: { en: 'No smoking inside', bg: 'Не се пуши вътре' },
        detail: { en: 'The balcony is fine.', bg: 'На балкона може.' },
      },
      {
        sign: 'party',
        kind: 'forbidden',
        title: { en: 'No parties', bg: 'Без партита' },
        detail: { en: '', bg: '' },
      },
      {
        sign: 'quiet',
        kind: 'asked',
        title: { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' },
        detail: { en: '', bg: '' },
      },
    ],
  }
  const removeRules = () =>
    db.execute(sql`delete from setting where key = 'checkin.house_rules'`)
  afterAll(removeRules)

  test.each(WIDTHS)(
    'the picked-out rules show as signs at %i px, and "All rules" opens their details and the full text',
    async (width) => {
      await putSetting('checkin.house_rules', HOME_RULES)
      const visitor = await visit(path(duringStay), width)
      const { page } = visitor
      const card = page.getByRole('region', { name: 'House rules' })
      await expect.poll(() => card.getByRole('listitem').count()).toBe(3)
      await expect(card.getByText('No smoking inside')).toBeVisible()
      await expect(card.getByText('Quiet after 22:00')).toBeVisible()
      // The compact row carries titles only.
      expect(await card.getByText('The balcony is fine.').isVisible()).toBe(
        false,
      )
      await shot(page, `s1-home-rules-${width}`)
      await expectClean(visitor)
      await expectAxeClean(page)

      await card.getByRole('button', { name: 'All rules' }).click()
      const full = page.getByRole('dialog', { name: 'House rules' })
      await expect(full.getByText('The balcony is fine.')).toBeVisible()
      await expect(
        full.getByText('Please leave the keys inside.'),
      ).toBeVisible()
      await expect(full.getByText('Version 3')).toBeVisible()
      await expectAxeClean(page)
      await shot(page, `s1-home-rules-all-${width}`)
      await full.getByRole('button', { name: 'Done' }).click()
      await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
      await visitor.context.close()
    },
  )

  test('in Bulgarian the titles are the Bulgarian ones', async () => {
    await putSetting('checkin.house_rules', HOME_RULES)
    const visitor = await visit(`${path(duringStay)}?lang=bg`, 320)
    const card = visitor.page.getByRole('region', { name: 'Правила за дома' })
    await expect(card.getByText('Не се пуши вътре')).toBeVisible()
    await shot(visitor.page, 's1-home-rules-bg-320')
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })

  test('no card when no rule is picked out, or when there are no rules at all', async () => {
    await putSetting('checkin.house_rules', { ...HOME_RULES, highlights: [] })
    const none = await visit(path(duringStay), 320)
    await expect(
      none.page.getByRole('heading', { name: 'Enjoy your stay' }),
    ).toBeVisible()
    await expect
      .poll(() =>
        none.page.getByRole('region', { name: 'House rules' }).count(),
      )
      .toBe(0)
    await none.context.close()

    await removeRules()
    const unset = await visit(path(duringStay), 320)
    await expect(
      unset.page.getByRole('heading', { name: 'Enjoy your stay' }),
    ).toBeVisible()
    await expect
      .poll(() =>
        unset.page.getByRole('region', { name: 'House rules' }).count(),
      )
      .toBe(0)
    await unset.context.close()
  })
})

/** Buttons whose label box (the width inside the padding) is under 5 of their own font size: the label breaks
 * into a letter or two per line. */
async function crampedButtons(page: Page): Promise<Array<string>> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.ui-button')]
      .filter((button) => button.offsetParent !== null)
      .map((button) => {
        const style = getComputedStyle(button)
        const box =
          button.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight)
        return { text: button.innerText, ems: box / parseFloat(style.fontSize) }
      })
      .filter(({ ems }) => ems < 5)
      .map(({ text, ems }) => `"${text}" ${ems.toFixed(1)}em`),
  )
}

/** Words in the visible tab labels that break across two lines. */
async function splitTabWords(page: Page): Promise<Array<string>> {
  return page.evaluate(() => {
    const links = [
      ...document.querySelectorAll<HTMLElement>('.ui-shell__nav a'),
    ].filter((link) => link.offsetParent !== null)
    return links.flatMap((link) => {
      const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
      const split: Array<string> = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          const tops = new Set(
            [...range.getClientRects()].map((rect) => Math.round(rect.top)),
          )
          if (tops.size > 1) split.push(word[0])
        }
      }
      return split
    })
  })
}

describe('larger text on a small phone (decision 99; WCAG 1.4.4 and 1.4.10)', () => {
  test.each(
    (['bg', 'en'] as const).flatMap((lang) =>
      [
        { name: 'home', rest: '' },
        { name: 'access', rest: '/access' },
        { name: 'check-in', rest: '/check-in' },
      ].map((page) => ({ ...page, lang })),
    ),
  )(
    '$name in $lang at 320 px with the text at 200%: no sideways scroll, room for button labels, whole tab words',
    async ({ name, lang, rest }) => {
      const visitor = await visit(
        path(beforeArrival, `${rest}?lang=${lang}`),
        320,
      )
      const { page } = visitor
      // Through the CSSOM: the page's CSP refuses an added style sheet.
      await page.evaluate(() =>
        document.documentElement.style.setProperty(
          'font-size',
          '200%',
          'important',
        ),
      )
      // The elements that reach past the screen's edge, named in the failure message.
      const over = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth
        return (
          [...document.querySelectorAll('body *')]
            .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
            // Not inside a box that clips it (a table's scroll area).
            .filter((el) => {
              for (let up = el.parentElement; up; up = up.parentElement) {
                if (getComputedStyle(up).overflowX !== 'visible') return false
              }
              return true
            })
            // The innermost ones: the cause, not every box around it.
            .filter(
              (el) =>
                ![...el.children].some(
                  (child) => child.getBoundingClientRect().right > edge + 0.5,
                ),
            )
            .slice(0, 6)
            .map(
              (el) =>
                `${el.tagName}.${el.className} right=${Math.round(el.getBoundingClientRect().right)}`,
            )
        )
      })
      await shot(page, `s1-${name}-${lang}-text-200-320`)
      expect(await sidewaysOverflow(page), over.join('; ')).toBeLessThanOrEqual(
        0,
      )
      // Horizontal space stops growing with the text, so the words keep the room (buttons, card, gutter).
      expect(await crampedButtons(page)).toEqual([])
      // The tab labels stop growing past what fits; the icons and the page heading carry the large text.
      expect(await splitTabWords(page)).toEqual([])
      await visitor.context.close()
    },
  )
})

describe('fonts', () => {
  const preloads = (page: Page): Promise<Array<string>> =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLLinkElement>(
          'link[rel="preload"][as="font"]',
        ),
      ].map((link) => link.href),
    )

  test('a Bulgarian page preloads the Cyrillic text font, an English one does not', async () => {
    const bg = await visit(path(beforeArrival, '?lang=bg'), 320)
    expect(
      (await preloads(bg.page)).filter((href) =>
        href.includes('manrope-cyrillic'),
      ),
    ).toHaveLength(1)
    await expectClean(bg)
    await bg.context.close()

    const en = await visit(path(beforeArrival, '?lang=en'), 320)
    expect(
      (await preloads(en.page)).filter((href) => href.includes('cyrillic')),
    ).toEqual([])
    await en.context.close()
  })

  test('the stand-in face before Manrope arrives is about as wide, so the swap barely moves the text', async () => {
    const visitor = await visit(path(beforeArrival, '?lang=bg'), 320)
    const ratios = await visitor.page.evaluate(async () => {
      const samples = [
        'Регистрацията на престоя е задължителна. Направете я преди пристигане и кодът ще се появи.',
        'Check-in is required by law. Do it before you arrive and the door code will appear.',
      ]
      // A local() face loads too, though at once: wait for it before measuring.
      await Promise.all(
        samples.map((sample) =>
          document.fonts.load('400 20px "Manrope Fallback"', sample),
        ),
      )
      const width = (family: string, sample: string): number => {
        const span = document.createElement('span')
        span.style.cssText = `font: 400 20px ${family}; white-space: nowrap; position: absolute`
        span.textContent = sample
        document.body.append(span)
        const result = span.getBoundingClientRect().width
        span.remove()
        return result
      }
      // monospace after the stand-in: a missing system face would show as a large difference. Measured inside the
      // Bulgarian page, so Manrope draws its Bulgarian letter forms.
      return samples.map(
        (sample) =>
          width('"Manrope Fallback", monospace', sample) /
          width('Manrope', sample),
      )
    })
    for (const ratio of ratios) expect(Math.abs(ratio - 1)).toBeLessThan(0.02)
    await visitor.context.close()
  })
})

describe('the access page', () => {
  test('before check-in: the entrance text shows, the door code waits behind check-in', async () => {
    const visitor = await visit(path(beforeArrival, '/access'), 320)
    const text = await pageText(visitor.page)
    expect(text).toContain(ENTRANCE_TEXT.en)
    expect(text).toContain('Your door code appears after check-in')
    expect(text).not.toContain(DOOR_CODE)
    await shot(visitor.page, 's1-access-before-320')
    await expectClean(visitor)
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })

  test.each(WIDTHS)(
    'during the stay at %i px: the door code in large digits, the save hint, clean',
    async (width) => {
      const visitor = await visit(path(duringStay, '/access'), width)
      const { page } = visitor
      const digits = await page
        .locator('.ui-door-code__groups')
        .first()
        .innerText()
      expect(digits.replace(/\s+/g, '')).toBe(DOOR_CODE)
      const size = await page
        .locator('.ui-door-code__groups')
        .first()
        .evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
      expect(size).toBeGreaterThanOrEqual(40)
      await expect(page.getByText('Save your code on your phone')).toBeVisible()
      await expect(page.getByText(/saved on your phone/i)).toBeVisible()
      expect(await pageText(page)).not.toContain(LOCKBOX_CODE)
      await shot(page, `s1-access-code-${width}`)
      await expectClean(visitor)
      await expectAxeClean(page)
      await visitor.context.close()
    },
  )

  test('the page and its answers are not stored by caches that the guest does not control', async () => {
    const response = await fetch(`${server.url}${path(duringStay, '/access')}`)
    expect(response.headers.get('cache-control')).toBe('private, no-cache')
    expect(response.headers.get('x-robots-tag')).toContain('noindex')
    expect(response.headers.get('referrer-policy')).toBe('same-origin')
  })

  test('a replaced code shows the "your code has changed" banner and the new digits', async () => {
    const visitor = await visit(path(changedCode, '/access'), 320)
    await expect(visitor.page.getByText('Your code has changed')).toBeVisible()
    const digits = await visitor.page
      .locator('.ui-door-code__groups')
      .first()
      .innerText()
    expect(digits.replace(/\s+/g, '')).toBe('264817')
    await shot(visitor.page, 's1-access-changed-320')
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })

  test('a Bulgarian page shows the Bulgarian name of the door, an English page its name', async () => {
    const label = { en: 'Apartment door', bg: 'Врата на апартамента' }
    await db.execute(
      sql`update access_point set label = ${JSON.stringify(label)}::jsonb where id = ${doorPoint}`,
    )
    try {
      const bg = await visit(path(duringStay, '/access'), 320, {
        acceptLanguage: 'bg',
      })
      await expect(bg.page.getByText(label.bg)).toBeVisible()
      expect(await pageText(bg.page)).not.toContain(label.en)
      await bg.context.close()
      const en = await visit(path(duringStay, '/access'), 320, {
        acceptLanguage: 'en',
      })
      await expect(en.page.getByText(label.en)).toBeVisible()
      await en.context.close()
    } finally {
      await db.execute(
        sql`update access_point set label = null where id = ${doorPoint}`,
      )
    }
  })

  test('a stay without an apartment shows no code, and the confirming wording', async () => {
    const visitor = await visit(path(waiting, '/access'), 320)
    const text = await pageText(visitor.page)
    expect(text).toContain('We are confirming your apartment')
    expect(text).not.toContain(LOCKBOX_CODE)
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })
})

describe('"Code not working?"', () => {
  test('shows the night contact, tells the host, shows the backup code once and does not alert twice', async () => {
    const visitor = await visit(path(duringStay, '/access'), 320, {
      acceptLanguage: 'en',
      reducedMotion: 'reduce',
    })
    const { page } = visitor
    expect(await page.locator('.ui-door-code__groups').count()).toBeGreaterThan(
      0,
    )
    await page.getByRole('button', { name: 'Code not working?' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(NIGHT_PHONE)).toBeVisible()
    await expect(
      dialog.getByRole('link', { name: 'Call the host' }),
    ).toHaveAttribute('href', 'tel:+359888123456')
    await shot(page, 's1-access-not-working-dialog-320')
    await expectAxeClean(page)
    await dialog
      .getByRole('button', { name: 'Tell the host and show the backup code' })
      .click()
    await expect(dialog.getByText('The host has been told')).toBeVisible()
    expect(await countOpenAlerts('code_not_working')).toBe(1)
    await dialog.getByRole('button', { name: 'Show the backup code' }).click()
    const backup = page.locator('#backup-code')
    await expect(backup).toBeVisible()
    await expect(backup).toBeFocused()
    const backupDigits = await backup
      .locator('.ui-door-code__groups')
      .innerText()
    expect(backupDigits.replace(/\s+/g, '')).toBe(LOCKBOX_CODE)
    await shot(page, 's1-access-backup-320')
    await expectAxeClean(page)
    expect(await auditActions()).toEqual([
      'code_not_working_pressed',
      'lockbox_code_shown',
    ])
    await visitor.context.close()

    // A second press from another visit: still one alert, and the guest is told the host knows.
    const again = await visit(path(duringStay, '/access'), 1440, {
      reducedMotion: 'reduce',
    })
    await again.page.getByRole('button', { name: 'Code not working?' }).click()
    await again.page
      .getByRole('dialog')
      .getByRole('button', { name: 'Tell the host and show the backup code' })
      .click()
    await expect(
      again.page
        .getByRole('dialog')
        .getByText('The host was told a moment ago'),
    ).toBeVisible()
    expect(await countOpenAlerts('code_not_working')).toBe(1)
    await shot(again.page, 's1-access-not-working-again-1440')
    await expectClean(again)
    await again.context.close()
  })
})

describe('"Code not working?" follows the clock', () => {
  test('a page opened before check-in time offers the button once the clock passes it, without a reload', async () => {
    // Tomorrow's check-in, so the server too is before it (a phone clock behind the server's is moved forward).
    const early = await seedStay({
      arrivalIn: 1,
      departureIn: 3,
      checkedIn: true,
    })
    await seedGrant({
      stayId: early.stayId,
      accessPointId: doorPoint,
      pin: '593816',
    })
    const opensAt = sofiaWallTime(inDays(1), '15:00')
    const visitor = await visit(path(early, '/access'), 320, {
      reducedMotion: 'reduce',
      clockAt: new Date(opensAt.getTime() - 30_000),
    })
    const { page } = visitor
    await page.getByRole('button', { name: 'Code not working?' }).click()
    const dialog = page.getByRole('dialog')
    const report = dialog.getByRole('button', {
      name: 'Tell the host and show the backup code',
    })
    await expect(dialog.getByText(NIGHT_PHONE)).toBeVisible()
    await expect(dialog.getByText(/not active yet/)).toBeVisible()
    expect(await report.count()).toBe(0)

    // The minute check runs with the dialog still open: the button comes, the "not yet" text goes.
    await page.clock.fastForward(60_000)
    await expect(report).toBeVisible()
    expect(await dialog.getByText(/not active yet/).count()).toBe(0)
    await expectClean(visitor)
    await visitor.context.close()
  })

  test('a phone whose clock runs late still offers the button inside the window', async () => {
    const late = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    await seedGrant({
      stayId: late.stayId,
      accessPointId: doorPoint,
      pin: '593816',
    })
    // The phone reads 30 seconds before yesterday's check-in time; the server is well inside the window.
    const opensAt = sofiaWallTime(inDays(-1), '15:00')
    const visitor = await visit(path(late, '/access'), 320, {
      reducedMotion: 'reduce',
      clockAt: new Date(opensAt.getTime() - 30_000),
    })
    const { page } = visitor
    await page.getByRole('button', { name: 'Code not working?' }).click()
    const dialog = page.getByRole('dialog')

    await expect(
      dialog.getByRole('button', {
        name: 'Tell the host and show the backup code',
      }),
    ).toBeVisible()
    expect(await dialog.getByText(/not active yet/).count()).toBe(0)
    await expectClean(visitor)
    await visitor.context.close()
  })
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
  test('the saved access page still shows the code and, in "Code not working?", the night contact', async () => {
    const connection = await openConnection()
    const context = await browser.newContext({
      viewport: { width: 390, height: HEIGHT },
    })
    const page = await context.newPage()
    await page.goto(`${connection.url}${path(duringStay, '/access')}`)
    await expect(page.getByText(/saved on your phone and opens/i)).toBeVisible({
      timeout: 20_000,
    })
    connection.cut()
    await page.reload()
    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    await page.getByRole('button', { name: 'Code not working?' }).click()
    await expect(page.getByRole('dialog').getByText(NIGHT_PHONE)).toBeVisible()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Tell the host and show the backup code' })
      .click()
    await expect(
      page.getByRole('dialog').getByText(/call the number above/i),
    ).toBeVisible()
    await context.close()
  })

  test('a door code that arrives while the page is open is in the saved copy', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const grant = await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '618204',
    })
    // Still being made at the lock: the page says the code is being prepared and checks again every 30 seconds.
    await db.execute(
      sql`update access_grant set status = 'creating', confirmed_at = null where id = ${grant}`,
    )
    const connection = await openConnection()
    const { page, context } = await openSaved(connection, stay, {
      clockAt: new Date(),
    })
    await expect(page.getByText('Your code is being prepared')).toBeVisible()

    await db.execute(
      sql`update access_grant set status = 'confirmed', confirmed_at = now() where id = ${grant}`,
    )
    await page.clock.fastForward(30_000)
    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    await expect
      .poll(() => savedCopyHas(page, 'ui-door-code__groups'), SAVE_WAIT)
      .toBe(true)

    connection.cut()
    await page.reload()
    const digits = await page
      .locator('.ui-door-code__groups')
      .first()
      .innerText()
    expect(digits.replace(/\s+/g, '')).toBe('618204')
    await context.close()
  })

  test('the backup code shown by "Code not working?" is in the saved copy', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '402716',
    })
    const connection = await openConnection()
    const { page, context } = await openSaved(connection, stay, {
      reducedMotion: 'reduce',
    })
    await page.getByRole('button', { name: 'Code not working?' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Tell the host and show the backup code' })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Show the backup code' })
      .click()
    await expect(page.locator('#backup-code')).toBeVisible()
    await expect
      .poll(() => savedCopyHas(page, 'id="backup-code"'), SAVE_WAIT)
      .toBe(true)

    connection.cut()
    await page.reload()
    const backupDigits = await page
      .locator('#backup-code .ui-door-code__groups')
      .innerText()
    expect(backupDigits.replace(/\s+/g, '')).toBe(LOCKBOX_CODE)
    await context.close()
  })
})

const SAVE_WAIT = { timeout: 20_000 }

/** Opens the access page through the proxy and waits until it is saved on the phone. */
async function openSaved(
  connection: { readonly url: string },
  stay: SeededStay,
  options: Pick<VisitOptions, 'clockAt' | 'reducedMotion'>,
): Promise<{ readonly page: Page; readonly context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: 390, height: HEIGHT },
    ...(options.reducedMotion ? { reducedMotion: options.reducedMotion } : {}),
  })
  const page = await context.newPage()
  if (options.clockAt) await page.clock.install({ time: options.clockAt })
  await page.goto(`${connection.url}${path(stay, '/access')}`)
  // A page still waiting for its code has no save hint to read, so this looks at the saved copy itself.
  await expect.poll(() => savedCopyHas(page, '<main'), SAVE_WAIT).toBe(true)
  return { page, context }
}

/** Whether the copy of this page saved on the phone contains `text`. */
function savedCopyHas(page: Page, text: string): Promise<boolean> {
  return page.evaluate(async (wanted) => {
    const saved = await caches.match(`${location.origin}${location.pathname}`)
    return saved ? (await saved.text()).includes(wanted) : false
  }, text)
}
