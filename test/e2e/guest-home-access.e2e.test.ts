// The guest shell and home page (/s/<token>) in Chromium against the production build: one generic page for every dead
// link, English and Bulgarian, the stages of the home page and the house rules on it, no CSP violation, no sideways
// scroll at 320 and 1440 px and no WCAG 2.2 AA problem (axe). The text-size and font checks are in
// guest-home-text.e2e.test.ts and the access page in guest-access.e2e.test.ts and guest-access-offline.e2e.test.ts. Set
// UI_SCREENS_DIR to save full-page screenshots there.
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  DOOR_CODE,
  ENTRANCE_TEXT,
  LOCKBOX_CODE,
  db,
  putSetting,
  seedStay,
} from '../support/guest-pages-seed'
import '../support/locator-matchers'
import {
  browser,
  server,
  HEIGHT,
  sidewaysOverflow,
  WIDTHS,
  beforeArrival,
  duringStay,
  waiting,
  held,
  revoked,
  visit,
  shot,
  expectClean,
  expectAxeClean,
  pageText,
  path,
  startSuite,
  endSuite,
} from './guest-home-access.test-support'

beforeAll(startSuite)
afterAll(endSuite)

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

  test.each(['en', 'bg'])(
    'the skyline is embedded and the first action is above the tabs on short phones in %s',
    async (lang) => {
      const visitor = await visit(path(beforeArrival, `?lang=${lang}`), 390)
      const { page } = visitor
      try {
        const panorama = page.locator('.guest-panorama')
        expect(
          await panorama.evaluate((el) => getComputedStyle(el).backgroundImage),
        ).toContain('data:image/svg+xml')
        const action = page.getByRole('main').getByRole('link', {
          name: lang === 'bg' ? 'Започнете регистрацията' : 'Start check-in',
        })
        for (const [width, height] of [
          [320, 640],
          [375, 667],
          [390, 844],
        ]) {
          await page.setViewportSize({ width, height })
          await page.evaluate(() => document.fonts.ready)
          const button = await action.boundingBox()
          const tabs = await page.locator('.ui-shell__nav').boundingBox()
          if (!button || !tabs)
            throw new Error('Missing check-in action or tabs')
          expect(
            button.y + button.height,
            `action at ${width} × ${height}`,
          ).toBeLessThanOrEqual(tabs.y)
          await expectClean(visitor)
        }
      } finally {
        await visitor.context.close()
      }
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

  test('the language switch fits the phone header and keeps the current page without scripts', async () => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 320, height: HEIGHT },
    })
    try {
      const page = await context.newPage()
      await page.goto(server.url + path(beforeArrival, '/access?lang=en'))
      const languages = page.getByRole('navigation', { name: 'Language' })
      const english = languages.getByRole('link', { name: /English/ })
      const bulgarian = languages.getByRole('link', { name: /Български/ })
      await expect(english).toHaveAttribute('aria-current', 'true')
      expect(await english.innerText()).toBe('EN')
      expect(await bulgarian.innerText()).toBe('БГ')
      const brand = await page.locator('.ui-shell__brand').boundingBox()
      const control = await bulgarian.boundingBox()
      if (!brand || !control) throw new Error('Missing header')
      expect(control.height).toBeGreaterThanOrEqual(44)
      expect(control.width).toBeGreaterThanOrEqual(44)
      expect(control.y).toBeLessThan(brand.y + brand.height)
      await bulgarian.click()
      await page.waitForURL(/\/access\?lang=bg$/)
      await expect(page.locator('html')).toHaveAttribute('lang', 'bg-BG')
      await expect(
        page
          .getByRole('navigation', { name: 'Език' })
          .getByRole('link', { name: /Български/ }),
      ).toHaveAttribute('aria-current', 'true')
      expect(await sidewaysOverflow(page)).toBe(0)
    } finally {
      await context.close()
    }
  })

  test('keyboard focus follows the visible desktop header from languages to stay tabs', async () => {
    const { page, context } = await visit(path(beforeArrival), 1440)
    try {
      const lastLanguage = page
        .getByRole('navigation', { name: 'Language' })
        .getByRole('link')
        .last()
      const home = page
        .getByRole('navigation', { name: 'Your stay' })
        .getByRole('link', { name: 'Home' })
      await lastLanguage.focus()
      await page.keyboard.press('Tab')
      await expect(home).toBeFocused()
      const languageBox = await lastLanguage.boundingBox()
      const homeBox = await home.boundingBox()
      if (!languageBox || !homeBox) throw new Error('Missing header links')
      expect(languageBox.x + languageBox.width).toBeLessThan(homeBox.x)
    } finally {
      await context.close()
    }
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

  test('direct bookings get a way to ask for help without a platform chat', async () => {
    const early = await seedStay({
      arrivalIn: 2,
      departureIn: 4,
      channel: 'direct',
    })
    const before = await visit(path(early), 320)
    expect(await pageText(before.page)).toContain('contact your host')
    expect(await pageText(before.page)).not.toContain('booking chat')
    await before.context.close()

    const active = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
      channel: 'direct',
    })
    for (const [lang, chat, contact] of [
      ['en', 'booking chat', 'Write to us'],
      ['bg', 'чата на резервацията', 'Пишете ни'],
    ] as const) {
      const { page, context } = await visit(path(active, `?lang=${lang}`), 320)
      expect(await pageText(page)).not.toContain(chat)
      await expect(page.getByRole('link', { name: contact })).toHaveAttribute(
        'href',
        path(active, `/report?lang=${lang}`),
      )
      await context.close()
    }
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
