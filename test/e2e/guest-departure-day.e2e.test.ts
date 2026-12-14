// The guest home on the departure day (decision 167) in Chromium against the production build: until the check-out
// time the next step is a check-out card with the time, the check-out guide and where to ask about a late check-out,
// worded by the booking's channel; the day before keeps the normal state with a quiet "ask in the chat" line. No CSP
// violation, no console error, no sideways scroll at 320 and 1440 px, axe WCAG 2.2 AA. Screenshots go to
// UI_SCREENS_DIR when it is set.
//
// The server runs on the real clock, so the departure-day stays get a late check-out override at 23:58 Sofia time
// today: the card shows all day, except in the last two minutes before midnight.
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  addBlock,
  createGuide,
  publishGuide,
} from '#/modules/guides/index.server'
import { sofiaWallTime } from '#/shared/sofia-time'
import { db, seedStay, today } from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import '../support/locator-matchers'
import {
  WIDTHS,
  endSuite,
  expectAxeClean,
  expectClean,
  pageText,
  path,
  shot,
  startSuite,
  visit,
} from './guest-home-access.test-support'

const CHECK_OUT_SLUG = 'leaving-the-apartment'
const LATE_CHECK_OUT = '23:58'

let leaving: SeededStay
let leavingDirect: SeededStay
let dayBefore: SeededStay

async function clearGuides(): Promise<void> {
  // Not "truncate … cascade": that would take the access points with it.
  await db.execute(sql`delete from guide`)
}

/** A shared check-out guide, shown once the guest has checked in. */
async function seedCheckOutGuide(): Promise<void> {
  const made = await createGuide(db, {
    title: { en: 'Leaving the apartment', bg: 'Как да напуснете' },
    category: 'check_out',
    apartmentId: null,
    visibility: 'after_check_in',
    sortOrder: 0,
  })
  if (!made.ok) throw new Error('the check-out guide was refused')
  const added = await addBlock(db, made.value.id, {
    type: 'steps',
    content: {
      steps: [
        {
          text: {
            en: 'Leave the keys on the table.',
            bg: 'Оставете ключовете на масата.',
          },
        },
      ],
    },
  })
  if (!added.ok) throw new Error('the check-out block was refused')
  const published = await publishGuide(db, made.value.id, new Date())
  if (!published.ok) throw new Error('the check-out guide did not publish')
}

beforeAll(async () => {
  await startSuite()
  await clearGuides()
  await seedCheckOutGuide()
  const checkOutAt = sofiaWallTime(today(), LATE_CHECK_OUT)
  leaving = await seedStay({
    arrivalIn: -2,
    departureIn: 0,
    checkedIn: true,
    checkOutAt,
  })
  leavingDirect = await seedStay({
    arrivalIn: -2,
    departureIn: 0,
    checkedIn: true,
    checkOutAt,
    channel: 'direct',
  })
  dayBefore = await seedStay({ arrivalIn: -1, departureIn: 1, checkedIn: true })
})

afterAll(async () => {
  await clearGuides()
  await endSuite()
})

describe('the departure day', () => {
  test.each(WIDTHS)(
    'at %i px: the check-out card with the time, the guide and the chat line, clean',
    async (width) => {
      const visitor = await visit(path(leaving), width)
      const { page } = visitor
      const card = page.getByRole('region', {
        name: `Check out by ${LATE_CHECK_OUT}`,
      })
      await expect(card).toBeVisible()
      await expect(
        card.getByRole('link', { name: 'Leaving the apartment' }),
      ).toHaveAttribute('href', `/s/${leaving.token}/guides/${CHECK_OUT_SLUG}`)
      const text = await card.innerText()
      expect(text).toContain(
        'Late check-out or something left behind? Ask in the booking chat.',
      )
      expect(await pageText(page)).not.toContain('Enjoy your stay')
      await expect(
        page.getByText('Departure day', { exact: true }),
      ).toBeVisible()
      // The guide list labels the category like the others.
      await expect(
        page.getByRole('heading', { level: 3, name: 'Check-out' }),
      ).toBeVisible()
      await shot(page, `g2-departure-day-${width}`)
      await expectClean(visitor)
      await expectAxeClean(page)
      await visitor.context.close()
    },
  )

  test('in Bulgarian, the card and its guide link are translated, and axe passes at 320 px', async () => {
    const visitor = await visit(path(leaving, '?lang=bg'), 320)
    const { page } = visitor
    const card = page.getByRole('region', {
      name: `Освободете апартамента до ${LATE_CHECK_OUT} ч.`,
    })
    await expect(card).toBeVisible()
    await expect(
      card.getByRole('link', { name: 'Как да напуснете' }),
    ).toBeVisible()
    expect(await card.innerText()).toContain(
      'Попитайте в чата на резервацията.',
    )
    await shot(page, 'g2-departure-day-bg-320')
    await expectClean(visitor)
    await expectAxeClean(page)
    await visitor.context.close()
  })

  test('a direct booking is told to write to us, through the report page', async () => {
    const visitor = await visit(path(leavingDirect), 320)
    const { page } = visitor
    const card = page.getByRole('region', {
      name: `Check out by ${LATE_CHECK_OUT}`,
    })
    expect(await card.innerText()).not.toContain('booking chat')
    await expect(
      card.getByRole('link', { name: 'Write to us' }),
    ).toHaveAttribute('href', `/s/${leavingDirect.token}/report`)
    await shot(page, 'g2-departure-day-direct-320')
    await expectClean(visitor)
    await expectAxeClean(page)
    await visitor.context.close()
  })
})

describe('the day before departure', () => {
  test.each(WIDTHS)(
    'at %i px: the normal state, with a quiet line about a late check-out',
    async (width) => {
      const visitor = await visit(path(dayBefore), width)
      const { page } = visitor
      await expect(
        page.getByRole('heading', { name: 'Enjoy your stay' }),
      ).toBeVisible()
      expect(
        await page.getByRole('heading', { name: /^Check out/ }).count(),
      ).toBe(0)
      expect(await pageText(page)).toContain(
        'Need a late check-out? Ask in the booking chat.',
      )
      await shot(page, `g2-day-before-${width}`)
      await expectClean(visitor)
      await expectAxeClean(page)
      await visitor.context.close()
    },
  )
})
