// The owner's ЕСТИ page in Chromium against the production build: export with the exact file bytes, discard and mark
// submitted. Each page at 320 and 1440 px: no CSP violation, no console error, no sideways scroll, axe WCAG 2.2 AA.
// Made-up people only; the file's content is never printed.
import { readFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import { A11_ID, insertStay } from '../support/insert-stay'
import { hydrated } from '../support/page-helpers'
import {
  db,
  WIDTHS,
  A10_ID,
  GUEST_FIRST_NAME,
  GUEST_DOCUMENT,
  visit,
  expectClean,
  putSetting,
  resetOps,
  raise,
  seedReportableStay,
  startSuite,
  endSuite,
} from './admin-ops.test-support'

beforeAll(() => startSuite(BOOKING_ID_START.adminOpsEsti, '198.51.100.32'))
afterAll(endSuite)

/** 'YYYY-MM-DD' as the ЕСТИ file writes days: DD.MM.YYYY. */
const dmy = (day: string): string =>
  `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`

/**
 * The file the export must hand the browser for the seeded guest, byte for byte: UTF-8 BOM, the header in the
 * portal's column order, one CRLF, the guest's row (Italian passport, so no personal number) with DD.MM.YYYY dates
 * and HH:MM times, no line break at the end. Written out here, not by the app's own CSV code; the place id, floor
 * and the entry's register id are read from the database.
 */
async function expectedCsv(): Promise<Buffer> {
  const today = sofiaDateOf(new Date())
  const facts = await db.execute(sql`
    select a.esti_place_uin, a.floor, r.register_uin from registration r join apartment a on a.id = r.apartment_id
    where r.status = 'exported'`)
  expect(facts.rows).toHaveLength(1)
  const row = facts.rows[0] ?? {}
  const checkIn = `${dmy(addDays(today, -1))} 15:00`
  const header = [
    'AccomodationPlaceUin',
    'AccomodationRegisterUin',
    'RegistrationDate',
    'IdentityNumber',
    'FirstName',
    'MiddleName',
    'LastName',
    'BirthDate',
    'GenderTypeCode',
    'IdentityDocumentTypeCode',
    'IdentityDocumentNumber',
    'IdentityDocumentCountryCode',
    'Floor',
    'Room',
    'CheckInDate',
    'CheckOutDate',
    'TouristPackage',
    'AvgNightPrice',
    'RegistrationTypeCode',
  ]
  const guest = [
    String(row.esti_place_uin),
    String(row.register_uin),
    checkIn,
    '',
    GUEST_FIRST_NAME,
    '',
    'Esempiano',
    '15.06.1979',
    'M',
    'PAS',
    GUEST_DOCUMENT,
    'IT',
    String(row.floor),
    'A10',
    checkIn,
    `${dmy(addDays(today, 2))} 11:00`,
    'FALSE',
    '120.00',
    'NEW',
  ]
  return Buffer.from(`\uFEFF${header.join(';')}\r\n${guest.join(';')}`, 'utf8')
}

describe('ЕСТИ stays registered outside the app', () => {
  test.each(WIDTHS)(
    'from the missing-details alert to confirmation and undo at %i px',
    async (width) => {
      await resetOps()
      const now = new Date()
      const today = sofiaDateOf(now)
      const arrivalOn = addDays(today, -4)
      const departureOn = addDays(today, -2)
      const { id, bookingId } = await insertStay(db, {
        apartmentId: A11_ID,
        arrivalOn,
        departureOn,
        numAdult: 2,
        numChild: 0,
      })
      await raise(
        {
          kind: 'esti_reminder',
          stay: {
            id,
            beds24BookingId: bookingId,
            apartmentCode: 'A11',
            arrivalOn,
            departureOn,
          },
          guestsMissing: true,
          guestsNotSubmitted: 0,
        },
        now,
      )
      const v = await visit('/admin/alerts', width)
      const { page } = v
      await expect
        .poll(() => page.getByText(/ЕСТИ needs guest details/).isVisible())
        .toBe(true)
      await page.getByRole('link', { name: 'Open ЕСТИ' }).click()
      await page.waitForURL('**/admin/esti')
      await hydrated(page)
      const missing = page.getByRole('region', {
        name: 'Missing guest details',
      })
      await missing.getByText(/2 guests booked/).waitFor()
      expect(await missing.innerText()).toContain(bookingId.toString(36))
      await expectClean(v, `esti-missing-${width}`)
      const confirm = missing.getByRole('button', {
        name: 'Already registered in ЕСТИ',
      })
      await confirm.click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await confirm.click()
      await dialog.getByRole('button', { name: 'Confirm registration' }).click()
      const history = page.getByRole('region', {
        name: 'Registered directly in ЕСТИ',
      })
      await history.getByText(/No CSV is needed/).waitFor()
      expect(await missing.count()).toBe(0)
      await expectClean(v, `esti-manual-${width}`)
      await page.reload()
      await hydrated(page)
      await history.getByRole('link', { name: 'Open stay' }).click()
      await page.waitForURL(`**/admin/stays/${id}#stay-guests`)
      await hydrated(page)
      expect(
        await page.getByRole('button', { name: 'Enter a guest' }).count(),
      ).toBe(0)
      await page.getByRole('button', { name: 'Undo confirmation' }).click()
      await dialog.getByRole('button', { name: 'Undo confirmation' }).click()
      await page.getByRole('button', { name: 'Enter a guest' }).waitFor()
      expect(
        (
          await db.execute(
            sql`select id from registration union all select id from guest union all select id from registration_batch`,
          )
        ).rows,
      ).toEqual([])
      await v.context.close()
    },
  )
})

describe('ЕСТИ', () => {
  let reportedStayId = ''

  beforeAll(async () => {
    await resetOps()
    await putSetting('stay.check_in_time', '15:00')
    await putSetting('stay.check_out_time', '11:00')
    await db.execute(
      sql`update apartment set esti_avg_night_price = 120.00 where id = ${A10_ID}`,
    )
    reportedStayId = await seedReportableStay()
  })

  test.each(WIDTHS)('shows the waiting rows at %i px', async (width) => {
    const v = await visit('/admin/esti', width)
    await expect
      .poll(() =>
        v.page
          .getByRole('button', { name: /Export CSV \(1 waiting\)/ })
          .count(),
      )
      .toBe(1)
    const text = (await v.page.locator('main').textContent()) ?? ''
    expect(text).toContain(`${GUEST_FIRST_NAME} E.`)
    expect(text).not.toContain('Esempiano')
    expect(text).not.toContain(GUEST_DOCUMENT)
    await expectClean(v, `esti-${width}`)
    await v.context.close()
  })

  test('export downloads the exact file, discard puts the rows back, submit moves the batch to the history', async () => {
    const v = await visit('/admin/esti', 1440)
    const exportButton = v.page
      .getByRole('button', { name: /Export CSV/ })
      .first()
    const [download] = await Promise.all([
      v.page.waitForEvent('download'),
      exportButton.click(),
    ])
    const bytes = await readFile(await download.path())
    expect(bytes.equals(await expectedCsv())).toBe(true)
    expect(download.suggestedFilename()).toMatch(
      /^esti-A10-\d{4}-\d{2}-\d{2}-.+\.csv$/,
    )
    await expect
      .poll(() =>
        v.page.getByRole('button', { name: 'Mark submitted' }).count(),
      )
      .toBe(1)
    expect((await v.page.locator('main').textContent()) ?? '').not.toContain(
      GUEST_DOCUMENT,
    )

    await v.page.getByRole('button', { name: 'Discard' }).click()
    const dialog = v.page.getByRole('dialog', { name: 'Discard this batch?' })
    await expect.poll(() => dialog.isVisible()).toBe(true)
    await dialog.getByRole('button', { name: 'Discard batch' }).click()
    await expect
      .poll(() =>
        v.page.getByRole('button', { name: 'Mark submitted' }).count(),
      )
      .toBe(0)
    await expect
      .poll(() =>
        v.page
          .getByRole('button', { name: /Export CSV \(1 waiting\)/ })
          .count(),
      )
      .toBe(1)

    const [second] = await Promise.all([
      v.page.waitForEvent('download'),
      v.page
        .getByRole('button', { name: /Export CSV/ })
        .first()
        .click(),
    ])
    expect((await readFile(await second.path())).length).toBeGreaterThan(3)
    const submit = v.page.getByRole('button', {
      name: 'Mark submitted',
      exact: true,
    })
    await submit.click()
    const confirm = v.page.getByRole('dialog', {
      name: 'Mark this batch submitted?',
    })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await submit.click()
    await confirm.getByRole('button', { name: 'Confirm submission' }).click()
    await expect
      .poll(() =>
        v.page.getByRole('button', { name: 'Mark submitted' }).count(),
      )
      .toBe(0)
    const history = v.page.getByRole('table', {
      name: 'Submitted and discarded batches',
    })
    await expect
      .poll(() => history.getByText('Submitted', { exact: true }).count())
      .toBe(1)
    expect(await history.getByText('Discarded', { exact: true }).count()).toBe(
      1,
    )
    await history.getByRole('button', { name: 'Undo submission' }).click()
    await v.page
      .getByRole('dialog', { name: 'Reopen this batch?' })
      .getByRole('button', { name: 'Reopen batch' })
      .click()
    await submit.click()
    await confirm.getByRole('button', { name: 'Confirm submission' }).click()
    await expect
      .poll(() => history.getByText('Submitted', { exact: true }).count())
      .toBe(1)
    await expectClean(v, 'esti-after-1440')
    const audit = await db.execute(
      sql`select action from audit_log order by at, id`,
    )
    expect(audit.rows.map((r) => r.action)).toEqual([
      'esti_exported',
      'esti_batch_discarded',
      'esti_exported',
      'esti_batch_marked_submitted',
      'esti_batch_reopened',
      'esti_batch_marked_submitted',
    ])
    await v.context.close()
  })

  test('stores the id ЕСТИ shows on a batch row; the correction names the guest, the change and that id', async () => {
    const v = await visit('/admin/esti', 1440)
    const history = v.page.getByRole('table', {
      name: 'Submitted and discarded batches',
    })
    await history.getByText(/1 row · ЕСТИ ids/).click()
    await history.getByLabel(/^ЕСТИ id of Lucrezio E\./).fill('R-2027/77')
    await history.getByRole('button', { name: 'Save id' }).click()
    await expect
      .poll(() => v.page.getByText('ЕСТИ id saved.').isVisible())
      .toBe(true)
    const stored = await db.execute(
      sql`select esti_registration_id from registration where status = 'submitted'`,
    )
    expect(stored.rows).toEqual([{ esti_registration_id: 'R-2027/77' }])
    const audit = await db.execute(
      sql`select subject_type, details from audit_log where action = 'esti_registration_id_set'`,
    )
    expect(audit.rows).toEqual([{ subject_type: 'registration', details: {} }])
    await v.context.close()

    const today = sofiaDateOf(new Date())
    await db.execute(
      sql`update stay set departure_on = ${addDays(today, 3)} where id = ${reportedStayId}`,
    )
    const after = await visit('/admin/esti', 1440)
    const corrections = after.page.getByRole('table', {
      name: 'Corrections to make in the ЕСТИ portal',
    })
    await expect.poll(() => corrections.getByRole('row').count()).toBe(2)
    const text = (await corrections.textContent()) ?? ''
    expect(text).toContain('Lucrezio E.')
    expect(text).toContain('Departure day')
    expect(text).toContain('R-2027/77')
    expect(text).not.toContain(GUEST_DOCUMENT)
    await expectClean(after, 'esti-corrections-1440')
    await after.context.close()
  })

  test('a missing price points to Settings and a guest registered manually is no longer waiting', async () => {
    await resetOps()
    await putSetting('stay.check_in_time', '15:00')
    await putSetting('stay.check_out_time', '11:00')
    await db.execute(
      sql`update apartment set esti_avg_night_price = null where id = ${A10_ID}`,
    )
    await seedReportableStay()
    const blocked = await visit('/admin/esti', 320)
    const page = blocked.page
    const list = page.getByRole('table', { name: 'Guest registrations' })
    await expect
      .poll(() => list.getByText('Blocked', { exact: true }).isVisible())
      .toBe(true)
    expect(
      await list.getByRole('link', { name: 'Settings' }).getAttribute('href'),
    ).toBe('/admin/settings')
    await page.getByRole('button', { name: 'Export CSV' }).first().click()
    await expect
      .poll(() => page.getByText(/No file made/).isVisible())
      .toBe(true)
    expect(await page.getByText(/Nothing to export/).count()).toBe(0)
    await expectClean(blocked, 'esti-blocked-320')
    await blocked.context.close()

    await db.execute(
      sql`update apartment set esti_avg_night_price = 120.00 where id = ${A10_ID}`,
    )
    const ready = await visit('/admin/esti', 320)
    await ready.page.getByRole('button', { name: 'Registered by hand' }).click()
    const dialog = ready.page.getByRole('dialog', {
      name: 'Already registered in the ЕСТИ portal?',
    })
    await dialog.getByRole('button', { name: 'Confirm registration' }).click()
    await expect
      .poll(() =>
        ready.page
          .getByText('Registered in the portal', { exact: true })
          .isVisible(),
      )
      .toBe(true)
    expect(
      await ready.page
        .getByRole('button', { name: /Export CSV .*waiting/ })
        .count(),
    ).toBe(0)
    await expectClean(ready, 'esti-registered-320')
    await ready.context.close()
  })
})
