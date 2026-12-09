// The online check-in page in Chromium against the production build: the house rules step, shown as signs with the
// full rules behind a link. Only made-up people.
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  db,
  RULES,
  stayWithLink,
  visit,
  shot,
  noSidewaysScroll,
  SHOW_MS,
  shows,
  hasCount,
  expectAxeClean,
  expectClean,
  SIGNS,
  SIGNS_VERSION,
  WORDS,
  KIND_WORDS,
  putRules,
  reachRules,
  startSuite,
  endSuite,
} from './guest-check-in.test-support'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'

beforeAll(() => startSuite(BOOKING_ID_START.guestCheckInRules))
afterAll(endSuite)

describe('house rules shown as signs', () => {
  afterAll(() => putRules(RULES))

  test.each([
    [1, 320, 'en'],
    [3, 320, 'en'],
    [3, 320, 'bg'],
    [3, 1440, 'en'],
    [8, 320, 'bg'],
    [8, 1440, 'en'],
  ] as const)(
    '%i picked out, at %i px in %s: each a sign with its title, the full text one tap away, and accepted as that version',
    async (count, width, lang) => {
      const signs = SIGNS.slice(0, count)
      await putRules({ ...RULES, version: SIGNS_VERSION, highlights: signs })
      const { token, stayId } = await stayWithLink({ numAdult: 1 })
      const v = await visit(`/s/${token}/check-in?lang=${lang}`, width)
      const { page } = v
      const w = WORDS[lang]
      const tag = `rules-signs-${count}-${lang}-${width}`
      await reachRules(page, lang)

      // One item per rule, in the owner's order, with the detail line when there is one.
      const list = page.getByRole('list', { name: w.rules })
      await hasCount(list.getByRole('listitem'), count)
      for (const rule of signs) {
        await shows(list.getByText(rule.title[lang], { exact: true }))
        if (rule.detail[lang] !== '')
          await shows(list.getByText(rule.detail[lang], { exact: true }))
      }
      // The sign is a picture: a screen reader hears in words whether a rule forbids or asks.
      const heard = await list.getByRole('listitem').allTextContents()
      expect(heard.map((text) => text.split(':')[0])).toEqual(
        signs.map((rule) => KIND_WORDS[lang][rule.kind]),
      )
      await shows(page.getByText(w.version))
      // The full text stays out of sight until asked for.
      expect(await page.getByText(w.lastParagraph).first().isVisible()).toBe(
        false,
      )
      await shot(page, `${tag}-1-step`)
      await expectAxeClean(page)
      await noSidewaysScroll(page)

      await page.getByRole('button', { name: w.full }).click()
      const full = page.getByRole('dialog', { name: w.rules })
      await shows(full.getByText(w.lastParagraph))
      await shows(full.getByText(w.version))
      await expectAxeClean(page)
      await shot(page, `${tag}-2-full`)
      await full.getByRole('button', { name: w.close }).click()
      await hasCount(page.getByRole('dialog'), 0)

      // Accepting records the version that carries these signs.
      await page.getByLabel(w.accept).check()
      await page.getByRole('button', { name: w.next }).click()
      await expect
        .poll(
          async () =>
            (
              await db.execute<{ version: number | null }>(
                sql`select house_rules_version as version from check_in where stay_id = ${stayId}`,
              )
            ).rows[0]?.version ?? null,
          { timeout: SHOW_MS },
        )
        .toBe(SIGNS_VERSION)
      await expectClean(v)
      await v.context.close()
    },
  )

  test('Continue without the tick on a phone with 8 rules: focus moves to the tick box and its error is in sight', async () => {
    await putRules({ ...RULES, version: SIGNS_VERSION, highlights: SIGNS })
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')
    await page.getByRole('button', { name: WORDS.en.next }).click()
    await shows(page.getByText('Accept the house rules to continue.'))

    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.getAttribute('name')),
      )
      .toBe('accept-house-rules')
    // In sight: inside the window and above the Continue bar fixed at the bottom edge.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const error = document.querySelector('.ui-check .ui-field__error')
          const bar = document.querySelector('.check-in-actions')
          if (!error || !bar) return 'missing'
          const box = error.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= bar.getBoundingClientRect().top
            ? 'in sight'
            : `top ${Math.round(box.top)}, bar ${Math.round(bar.getBoundingClientRect().top)}`
        }),
      )
      .toBe('in sight')
    await expectClean(v)
    await v.context.close()
  })

  test('with none picked out the full text shows as before, with no link to it', async () => {
    await putRules({ ...RULES, highlights: [] })
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')

    await shows(page.getByText(WORDS.en.lastParagraph))
    await hasCount(page.getByRole('list', { name: 'House rules' }), 0)
    await hasCount(page.getByRole('button', { name: WORDS.en.full }), 0)
    await v.context.close()
  })
})
