// The owner's save checks in Chromium against the production build. A form sends back what its inputs were filled
// from, not the page's newest data: another card's save reloads the page, and a stale form must still be refused.
// A change that leaves the form's own values alone (a guide published, a block moved, in this tab or another) keeps
// the version and must not refuse it, and a second save in a row must go through. After a refusal, "Load the latest" fills the form again from the
// newest data. "Another tab" is a direct database write here. Made-up content only.
import { sql } from 'drizzle-orm'
import type { Locator } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { addBlock, createGuide } from '#/modules/guides/index.server'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import {
  db,
  expectClean,
  visit,
  putSetting,
  startSuite,
  endSuite,
} from './admin-ops.test-support'

/** The start of the refusal, the same in every form. */
const REFUSED = 'This was changed in another tab or by another save'

beforeAll(() => startSuite(BOOKING_ID_START.adminStaleSaves, '198.51.100.39'))
afterAll(endSuite)

async function expectLine(scope: Locator, text: string): Promise<void> {
  await expect
    .poll(() => scope.getByText(text).isVisible(), { timeout: 5000 })
    .toBe(true)
}

async function forgetSettings(): Promise<void> {
  await db.execute(sql`delete from setting`)
  await db.execute(sql`delete from audit_log`)
}

async function storedHouseRules(): Promise<unknown> {
  const rows = await db.execute<{ value: unknown }>(
    sql`select value from setting where key = 'checkin.house_rules'`,
  )
  return rows.rows[0]?.value
}

describe('settings', () => {
  beforeAll(forgetSettings)
  afterAll(forgetSettings)

  test("house rules typed before another tab's save stay refused after another card's save reloads the page; the latest loads", async () => {
    await putSetting('checkin.house_rules', {
      version: 1,
      text: { en: 'First rules.', bg: 'Първи правила.' },
      highlights: [],
    })
    const v = await visit('/admin/settings', 1440)
    const card = v.page.getByRole('region', { name: 'House rules' })
    await card.getByLabel('English', { exact: true }).fill('Typed over v1.')
    // Another tab saves version 2.
    const newer = {
      version: 2,
      text: { en: 'Saved elsewhere.', bg: 'Запазено другаде.' },
      highlights: [],
    }
    await putSetting('checkin.house_rules', newer)
    // This tab saves another card, which reloads the page's data.
    const doors = v.page.getByRole('form', { name: /Door codes/ })
    await doors.getByRole('button', { name: /^Save/ }).click()
    await expectLine(doors, 'Nothing changed.')
    await expectLine(card, 'Version 1.')

    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expectLine(card, REFUSED)
    expect(await storedHouseRules()).toEqual(newer)
    await expectClean(v, 'settings-house-rules-load-latest-1440')

    await card.getByRole('button', { name: 'Load the latest' }).click()
    const english = card.getByLabel('English', { exact: true })
    await expect.poll(() => english.inputValue()).toBe('Saved elsewhere.')
    await expectLine(card, 'Version 2.')
    await english.fill('Seen and changed.')
    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expectLine(card, 'Saved as version 3.')
    expect(await storedHouseRules()).toMatchObject({ version: 3 })
    // A second save in a row is checked against version 3, the one this tab wrote.
    await english.fill('Changed again.')
    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expectLine(card, 'Saved as version 4.')
    expect(v.errors).toEqual([])
    await v.context.close()
  })

  test("a settings group typed before another tab's save stays refused after another group's save; two saves in a row go through", async () => {
    await putSetting('stay.check_in_time', '15:00')
    await putSetting('stay.check_out_time', '11:00')
    const v = await visit('/admin/settings', 1440)
    const times = v.page.getByRole('form', { name: /Stay times/ })
    const checkOut = times.getByLabel('Check-out time')
    await checkOut.fill('10:30')
    // Another tab saves the same key.
    await putSetting('stay.check_out_time', '12:00')
    const doors = v.page.getByRole('form', { name: /Door codes/ })
    await doors.getByRole('button', { name: /^Save/ }).click()
    await expectLine(doors, 'Nothing changed.')

    await times.getByRole('button', { name: /^Save/ }).click()
    await expectLine(times, REFUSED)
    const stored = await db.execute<{ value: unknown }>(
      sql`select value from setting where key = 'stay.check_out_time'`,
    )
    expect(stored.rows[0]?.value).toBe('12:00')

    await times.getByRole('button', { name: 'Load the latest' }).click()
    await expect.poll(() => checkOut.inputValue()).toBe('12:00')
    await checkOut.fill('10:30')
    await times.getByRole('button', { name: /^Save/ }).click()
    await expectLine(times, 'Saved 1 setting.')
    await checkOut.fill('10:45')
    await times.getByRole('button', { name: /^Save/ }).click()
    await expectLine(times, 'Saved 1 setting.')
    expect(v.errors).toEqual([])
    await v.context.close()
  })
})

describe('the guide editor', () => {
  const text = (en: string) => ({
    type: 'text',
    content: { body: { en, bg: '' } },
  })
  let guideId = ''

  beforeAll(async () => {
    await db.execute(sql`delete from guide`)
    const made = await createGuide(db, {
      title: { en: 'Stale check guide', bg: '' },
      category: 'area',
      apartmentId: null,
      visibility: 'before_check_in',
      sortOrder: 0,
    })
    if (!made.ok) throw new Error('the guide was refused')
    guideId = made.value.id
    for (const body of ['First block.', 'Second block.']) {
      const added = await addBlock(db, guideId, text(body))
      if (!added.ok) throw new Error('a block was refused')
    }
  })
  afterAll(async () => {
    await db.execute(sql`delete from guide`)
  })

  test("details: publishing in this tab does not refuse a save, two saves in a row go through, and another tab's title is not overwritten", async () => {
    const v = await visit(`/admin/guides/${guideId}`, 1440)
    const details = v.page.getByRole('form', { name: 'Guide details' })
    const title = details.getByLabel('Title (English)')
    const save = details.getByRole('button', { name: 'Save details' })
    await title.fill('Typed before publishing')
    await v.page.getByRole('button', { name: 'Publish' }).click()
    await expect
      .poll(() => v.page.getByRole('button', { name: 'Unpublish' }).isVisible())
      .toBe(true)
    await save.click()
    await expectLine(details, 'Saved.')
    await title.fill('Saved twice')
    await save.click()
    await expectLine(details, 'Saved.')

    await title.fill('Typed before the other tab')
    // Another tab renames the guide; this tab then unpublishes it, which reloads the page's data.
    await db.execute(sql`
      update guide set title = '{"en":"Renamed elsewhere","bg":""}'::jsonb, updated_at = now() where id = ${guideId}`)
    await v.page.getByRole('button', { name: 'Unpublish' }).click()
    await expect
      .poll(() => v.page.getByRole('button', { name: 'Publish' }).isVisible())
      .toBe(true)
    await save.click()
    await expectLine(details, REFUSED)
    const stored = await db.execute<{ en: string }>(
      sql`select title->>'en' as en from guide where id = ${guideId}`,
    )
    expect(stored.rows[0]?.en).toBe('Renamed elsewhere')

    await details.getByRole('button', { name: 'Load the latest' }).click()
    await expect.poll(() => title.inputValue()).toBe('Renamed elsewhere')
    expect(v.errors).toEqual([])
    await v.context.close()
  })

  test("a block: a move in this tab does not refuse its save, and another tab's edit is not overwritten", async () => {
    const v = await visit(`/admin/guides/${guideId}`, 1440)
    const page = v.page
    const form = page.getByRole('form', { name: 'Edit block' })
    const body = form.getByLabel('Text (English)')
    const firstSummary = () =>
      page.locator('.guides-block__about').first().innerText()

    // Block 1 is edited while block 2 moves up past it: its place changes, not its content.
    await page.getByRole('button', { name: 'Edit block 1 (Text)' }).click()
    expect(await body.inputValue()).toBe('First block.')
    await body.fill('First block, edited.')
    await page.getByRole('button', { name: 'Move block 2 (Text) up' }).click()
    await expect.poll(firstSummary).toContain('Second block.')
    await form.getByRole('button', { name: 'Save block' }).click()
    await expect.poll(() => form.count()).toBe(0)

    // The edited block is now block 2. Another tab edits it; this tab moves it back up, which reloads the page.
    await page.getByRole('button', { name: 'Edit block 2 (Text)' }).click()
    await body.fill('Typed before the other tab.')
    await db.execute(sql`
      update guide_block set content = '{"body":{"en":"Edited elsewhere.","bg":""}}'::jsonb, updated_at = now()
      where guide_id = ${guideId} and content->'body'->>'en' = 'First block, edited.'`)
    await page.getByRole('button', { name: 'Move block 1 (Text) down' }).click()
    await expect.poll(firstSummary).toContain('Edited elsewhere.')
    await form.getByRole('button', { name: 'Save block' }).click()
    await expectLine(form, REFUSED)
    const stored = await db.execute<{ en: string }>(sql`
      select content->'body'->>'en' as en from guide_block where guide_id = ${guideId} order by sort_order`)
    expect(stored.rows.map((row) => row.en)).toEqual([
      'Edited elsewhere.',
      'Second block.',
    ])

    await form.getByRole('button', { name: 'Load the latest' }).click()
    await expect.poll(() => body.inputValue()).toBe('Edited elsewhere.')
    expect(v.errors).toEqual([])
    await v.context.close()
  })
})
