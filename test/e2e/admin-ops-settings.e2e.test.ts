// The owner's settings page in Chromium against the production build: a group save, a refusal, and access points with
// the masked lockbox code. Each page at 320 and 1440 px: no CSP violation, no console error, no sideways scroll, axe
// WCAG 2.2 AA. Made-up people only.
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import {
  db,
  WIDTHS,
  LOCKBOX_CODE,
  visit,
  shoot,
  expectClean,
  resetOps,
  startSuite,
  endSuite,
} from './admin-ops.test-support'

beforeAll(() => startSuite(BOOKING_ID_START.adminOpsSettings, '198.51.100.33'))
afterAll(endSuite)

describe('settings', () => {
  beforeAll(resetOps)

  test.each(WIDTHS)(
    'house rules at %i px: rules picked out as signs are saved as a new version, kept after a reload, and removable',
    async (width) => {
      await db.execute(
        sql`delete from setting where key = 'checkin.house_rules'`,
      )
      const v = await visit('/admin/settings', width)
      const { page } = v
      const card = page.getByRole('region', { name: 'House rules' })
      const saved = async (text: string) =>
        expect.poll(() => card.getByText(text).isVisible()).toBe(true)
      await card
        .getByLabel('English', { exact: true })
        .fill('No smoking inside.')
      await card
        .getByLabel('Bulgarian', { exact: true })
        .fill('Вътре не се пуши.')

      // A rule with no title in one language cannot be saved: the browser stops at the empty field.
      await card.getByRole('button', { name: 'Add a rule' }).click()
      const first = card.getByRole('group', { name: 'Rule 1' })
      // The keyboard lands in the new rule.
      await expect
        .poll(() =>
          first
            .getByLabel('Sign')
            .evaluate((el) => el === document.activeElement),
        )
        .toBe(true)
      await first.getByLabel('Sign').selectOption('smoking')
      await first.getByLabel('Title, English').fill('No smoking inside')
      await card.getByRole('button', { name: 'Save house rules' }).click()
      expect(
        await first
          .getByLabel('Title, Bulgarian')
          .evaluate((field: HTMLInputElement) => field.validity.valueMissing),
      ).toBe(true)
      expect(
        (
          await db.execute(
            sql`select 1 from setting where key = 'checkin.house_rules'`,
          )
        ).rows,
      ).toEqual([])

      await first.getByLabel('Title, Bulgarian').fill('Не се пуши вътре')
      await first.getByLabel('Detail, English').fill('The balcony is fine.')
      await card.getByRole('button', { name: 'Add a rule' }).click()
      const second = card.getByRole('group', { name: 'Rule 2' })
      await second.getByLabel('Sign').selectOption('quiet')
      await second.getByLabel('Shown as').selectOption('asked')
      await second.getByLabel('Title, English').fill('Quiet after 22:00')
      await second.getByLabel('Title, Bulgarian').fill('Тишина след 22:00')
      await card.getByRole('button', { name: 'Save house rules' }).click()
      await saved('Saved as version 1.')
      await expectClean(v, `settings-house-rules-${width}`)

      const stored = await db.execute<{ value: { highlights: unknown } }>(
        sql`select value from setting where key = 'checkin.house_rules'`,
      )
      expect(stored.rows[0].value.highlights).toEqual([
        {
          sign: 'smoking',
          kind: 'forbidden',
          title: { en: 'No smoking inside', bg: 'Не се пуши вътре' },
          detail: { en: 'The balcony is fine.', bg: '' },
        },
        {
          sign: 'quiet',
          kind: 'asked',
          title: { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' },
          detail: { en: '', bg: '' },
        },
      ])

      // After a reload the rules are there, in order; moving one up and removing one each make a new version.
      await page.reload()
      await expect
        .poll(() => first.getByLabel('Title, English').inputValue())
        .toBe('No smoking inside')
      await second.getByRole('button', { name: 'Move up rule 2' }).click()
      await expect
        .poll(() => first.getByLabel('Title, English').inputValue())
        .toBe('Quiet after 22:00')
      await second.getByRole('button', { name: 'Remove rule 2' }).click()
      await expect.poll(() => card.getByRole('group').count()).toBe(1)
      // The removed rule's button is gone: the keyboard moves to "Add a rule", not to the top of the page.
      await expect
        .poll(() =>
          card
            .getByRole('button', { name: 'Add a rule' })
            .evaluate((el) => el === document.activeElement),
        )
        .toBe(true)
      await card.getByRole('button', { name: 'Save house rules' }).click()
      await saved('Saved as version 2.')
      const after = await db.execute<{
        value: { highlights: Array<{ sign: string }> }
      }>(sql`select value from setting where key = 'checkin.house_rules'`)
      expect(after.rows[0].value.highlights.map((rule) => rule.sign)).toEqual([
        'quiet',
      ])
      await v.context.close()
      // Leave the settings and their audit trail as the next tests expect to find them.
      await db.execute(
        sql`delete from setting where key = 'checkin.house_rules'`,
      )
      await db.execute(
        sql`delete from audit_log where subject_id = 'checkin.house_rules'`,
      )
    },
  )

  test('house rules from a tab opened before another save are refused, and save after a reload', async () => {
    const forget = async () => {
      await db.execute(
        sql`delete from setting where key = 'checkin.house_rules'`,
      )
      await db.execute(
        sql`delete from audit_log where subject_id = 'checkin.house_rules'`,
      )
    }
    await forget()
    const v = await visit('/admin/settings', 1440)
    const card = v.page.getByRole('region', { name: 'House rules' })
    await card
      .getByLabel('English', { exact: true })
      .fill('Typed in a stale tab.')
    await card
      .getByLabel('Bulgarian', { exact: true })
      .fill('Написано в стар раздел.')
    // Another tab saved the first rules while this one was open.
    await db.execute(sql`
      insert into setting (key, value) values ('checkin.house_rules',
        '{"version":1,"text":{"en":"Saved elsewhere.","bg":"Запазено другаде."},"highlights":[]}'::jsonb)`)

    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expect
      .poll(() =>
        card
          .getByText(
            'This was changed in another tab or by another save, so nothing was saved. Load the latest to see it (it replaces what you typed here), then save again.',
          )
          .isVisible(),
      )
      .toBe(true)
    const kept = await db.execute<{
      value: { version: number; text: { en: string } }
    }>(sql`select value from setting where key = 'checkin.house_rules'`)
    expect(kept.rows[0].value).toMatchObject({
      version: 1,
      text: { en: 'Saved elsewhere.' },
    })

    await v.page.reload()
    await expect
      .poll(() => card.getByLabel('English', { exact: true }).inputValue())
      .toBe('Saved elsewhere.')
    await card.getByLabel('English', { exact: true }).fill('Seen and changed.')
    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expect
      .poll(() => card.getByText('Saved as version 2.').isVisible())
      .toBe(true)
    await v.context.close()
    await forget()
  })

  test.each(WIDTHS)('renders every group at %i px', async (width) => {
    const v = await visit('/admin/settings', width)
    await expect
      .poll(() =>
        v.page
          .getByRole('heading', { name: 'Stay times and guest links' })
          .count(),
      )
      .toBe(1)
    await expectClean(v, `settings-${width}`)
    await v.context.close()
  })

  test('saves a group, refuses a bad value without storing anything, and audits by key name', async () => {
    const v = await visit('/admin/settings', 1440)
    const stayForm = v.page.getByRole('form', { name: /Stay times/ })
    await stayForm.getByLabel('Check-in time').fill('15:30')
    await stayForm.getByLabel('Check-out time').fill('11:00')
    await stayForm.getByRole('button', { name: /^Save/ }).click()
    await expect
      .poll(() => v.page.getByText('Saved 2 settings.').isVisible())
      .toBe(true)

    const doors = v.page.getByRole('form', { name: /Door codes/ })
    await doors.getByLabel(/PIN length/).fill('3')
    await doors.getByRole('button', { name: /^Save/ }).click()
    await expect
      .poll(() =>
        v.page
          .getByText('Nothing was saved. Check the marked fields.')
          .isVisible(),
      )
      .toBe(true)

    const stored = await db.execute(sql`select key from setting order by key`)
    expect(stored.rows.map((r) => r.key)).toEqual([
      'stay.check_in_time',
      'stay.check_out_time',
    ])
    const audit = await db.execute(
      sql`select subject_id, details from audit_log where action = 'settings_changed' order by subject_id`,
    )
    expect(audit.rows.map((r) => r.subject_id)).toEqual([
      'stay.check_in_time',
      'stay.check_out_time',
    ])
    expect(JSON.stringify(audit.rows)).not.toContain('15:30')
    await v.context.close()
  })

  test('"Send a test alert": no channel is set up in this environment, so both say so, audited; a second press within 30 s waits', async () => {
    const v = await visit('/admin/settings', 320)
    const panel = v.page.getByRole('region', {
      name: 'Test the alert channels',
    })
    await panel.getByRole('button', { name: 'Send a test alert' }).click()
    await expect
      .poll(() =>
        panel
          .getByText('No alert channel is set up, so nothing was sent.')
          .isVisible(),
      )
      .toBe(true)
    expect(await panel.locator('dd').allInnerTexts()).toEqual([
      'Not set up',
      'Not set up',
    ])
    const audit = await db.execute(
      sql`select subject_type, subject_id, details from audit_log where action = 'test_alert_sent'`,
    )
    expect(audit.rows).toEqual([
      {
        subject_type: 'integration',
        subject_id: 'alert_channels',
        details: { telegram: 'not_set_up', email: 'not_set_up' },
      },
    ])
    await expectClean(v, 'settings-test-alert-320')

    await panel.getByRole('button', { name: 'Send a test alert' }).click()
    await expect
      .poll(() => panel.getByText(/A test was sent moments ago/).isVisible())
      .toBe(true)
    expect(
      (
        await db.execute(
          sql`select 1 from audit_log where action = 'test_alert_sent'`,
        )
      ).rows,
    ).toHaveLength(1)
    await v.context.close()
  })

  test('creates a lockbox, keeps its code out of the page until "Show code", then edits it', async () => {
    const v = await visit('/admin/settings', 1440)
    await v.page.getByRole('button', { name: 'Add an access point' }).click()
    const form = v.page
      .getByRole('form')
      .filter({ hasText: 'Add access point' })
    await form.getByLabel('Name').fill('Gate lockbox')
    await form.getByLabel('Kind').selectOption('lockbox')
    await form.getByLabel('How guests get in').selectOption('static_code')
    await form.getByLabel('Code').fill(LOCKBOX_CODE)
    await form.getByLabel('Role').selectOption('fallback')
    await form.getByLabel('Shown to guests').selectOption('arrival_day')
    await form.getByRole('button', { name: 'Add access point' }).click()
    const card = v.page.getByRole('article', { name: 'Gate lockbox' })
    await expect.poll(() => card.isVisible()).toBe(true)
    expect(await v.page.content()).not.toContain(LOCKBOX_CODE)
    await shoot(v.page, 'settings-access-points-1440')

    await card.getByRole('button', { name: 'Show code' }).click()
    await expect
      .poll(() => v.page.getByTestId('lockbox-code').textContent())
      .toBe(LOCKBOX_CODE)
    await card.getByRole('button', { name: 'Hide code' }).click()
    await expect.poll(() => v.page.getByTestId('lockbox-code').count()).toBe(0)
    const reveals = await db.execute(
      sql`select subject_type, details from audit_log where action = 'lockbox_code_revealed'`,
    )
    expect(reveals.rows).toEqual([
      { subject_type: 'access_point', details: {} },
    ])

    await card.getByRole('button', { name: 'Edit Gate lockbox' }).click()
    const edit = card.getByRole('form')
    await edit.getByLabel('Name').fill('Gate lockbox (new)')
    await edit.getByRole('button', { name: 'Save access point' }).click()
    await expect
      .poll(() =>
        v.page.getByRole('article', { name: 'Gate lockbox (new)' }).isVisible(),
      )
      .toBe(true)
    const audit = await db.execute(
      sql`select details from audit_log where action = 'access_point_changed' order by at, id`,
    )
    expect(audit.rows).toHaveLength(2)
    expect(JSON.stringify(audit.rows)).not.toContain(LOCKBOX_CODE)
    expect(v.errors).toEqual([])
    await v.context.close()
  })
  test("saves an apartment's ЕСТИ fields, refuses a bad one without storing anything, and audits field names", async () => {
    const A11_ID = '019b0000-0000-7000-8000-000000000a11'
    const [before] = (
      await db.execute(
        sql`select esti_place_uin, floor, esti_avg_night_price from apartment where id = ${A11_ID}`,
      )
    ).rows as ReadonlyArray<Record<string, unknown> | undefined>
    try {
      const v = await visit('/admin/settings', 320)
      const form = v.page.getByRole('form', {
        name: 'ЕСТИ fields of Apartment A11',
      })
      await form.getByLabel('ЕСТИ place id').fill('PL4411')
      await form.getByLabel('Floor').fill('4')
      await form.getByLabel('Default night price (euro)').fill('95.5')
      await form.getByRole('button', { name: 'Save A11' }).click()
      await expect
        .poll(() => form.getByText(/^Saved \d fields? of A11\.$/).isVisible())
        .toBe(true)
      const stored = await db.execute(
        sql`select esti_place_uin, floor, esti_avg_night_price::text as price from apartment where id = ${A11_ID}`,
      )
      expect(stored.rows[0]).toEqual({
        esti_place_uin: 'PL4411',
        floor: 4,
        price: '95.50',
      })

      await form.getByLabel('Floor').fill('top')
      await form.getByLabel('Default night price (euro)').fill('80')
      await form.getByRole('button', { name: 'Save A11' }).click()
      await expect
        .poll(() =>
          form
            .getByText('Nothing was saved. Check the marked fields.')
            .isVisible(),
        )
        .toBe(true)
      await expectClean(v, 'settings-apartment-esti-320')
      const after = await db.execute(
        sql`select floor, esti_avg_night_price::text as price from apartment where id = ${A11_ID}`,
      )
      expect(after.rows[0]).toEqual({ floor: 4, price: '95.50' })
      const audit = await db.execute(
        sql`select subject_type, subject_id, details from audit_log where action = 'apartment_changed'`,
      )
      expect(audit.rows).toHaveLength(1)
      expect(audit.rows[0]).toMatchObject({
        subject_type: 'apartment',
        subject_id: A11_ID,
      })
      expect(JSON.stringify(audit.rows)).not.toMatch(/PL4411|95/)
      await v.context.close()
    } finally {
      await db.execute(sql`
        update apartment set esti_place_uin = ${before?.esti_place_uin ?? null}, floor = ${before?.floor ?? null},
          esti_avg_night_price = ${before?.esti_avg_night_price ?? null} where id = ${A11_ID}`)
    }
  })
})
