// The online check-in page (/s/<token>/check-in) in Chromium against the production build: the whole path at 320 px
// and 1440 px in English, axe (WCAG 2.2 AA), CSP violations, console errors and sideways scroll. Only made-up people
// (obviously fake values). Set UI_SCREENS_DIR to save screenshots (they show form fields filled with fake values only).
// The Bulgarian path, a late guest, dead links, keyboard and the step in the address are in
// guest-check-in-variants.e2e.test.ts; the house rules signs in guest-check-in-rules.e2e.test.ts.
import { sql } from 'drizzle-orm'
import type { BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { hydrated, settled } from '../support/page-helpers'
import {
  db,
  MIDDLE,
  FAKE_DE,
  FAKE_LATE,
  stayWithLink,
  visit,
  shot,
  labelled,
  SHOW_MS,
  shows,
  hasCount,
  hasValue,
  expectAxeClean,
  expectClean,
  waitForDraftSaved,
  start,
  toDocument,
  fillForeignCard,
  noticeBeforeCitizenship,
  startSuite,
  endSuite,
} from './guest-check-in.test-support'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'

beforeAll(() => startSuite(BOOKING_ID_START.guestCheckIn))
afterAll(endSuite)

/**
 * "Share the link" in a browser without a share sheet: the link to the check-in page is copied, without the
 * language, and the page says so.
 */
async function shareByCopy(
  page: Page,
  context: BrowserContext,
  token: string,
): Promise<void> {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'share', { value: undefined }),
  )
  await page.getByRole('button', { name: 'Share the link' }).click()
  await shows(
    page.getByText('Link copied. Send it to the people staying with you.'),
  )
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(new URL(copied).pathname).toBe(`/s/${token}/check-in`)
  expect(new URL(copied).search).toBe('')
}

describe('the whole path in English', () => {
  test.each([320, 1440])(
    'a foreign lead guest checks in at %i px, and the details are never shown again',
    async (width) => {
      const { token, stayId } = await stayWithLink()
      const v = await visit(`/s/${token}/check-in?lang=en`, width)
      const { page } = v
      const tag = `check-in-en-${width}`
      await shows(
        page.getByRole('heading', { level: 1, name: 'Online check-in' }),
      )
      await shows(page.getByText('Guests in the booking: 2 adults'))
      // A wide screen keeps the tab bar, so it is the way back and the phone's "Exit" is not repeated.
      if (width >= 1440) {
        await shows(page.locator('.ui-shell__nav'))
        await hasCount(page.getByRole('link', { name: 'Exit', exact: true }), 0)
      }
      // The short privacy notice is on the first screen, readable without opening anything, and no field is on
      // that screen: nothing can be typed before it has been shown (GDPR Art. 13).
      const notice = page.getByRole('heading', {
        level: 3,
        name: 'How we use your data',
      })
      await shows(notice)
      await shows(page.getByText(/The controller is „Ел енд Ди“ ООД/))
      await hasCount(page.getByLabel('Citizenship'), 0)
      await shot(page, `${tag}-1-start`)
      await expectAxeClean(page)
      // The full notice opens from it: the complete text, what is kept (one card per kind of data) and the rights.
      await page.getByRole('button', { name: 'Read the full notice' }).click()
      const full = page.getByRole('dialog', { name: 'Privacy notice' })
      await shows(
        full.getByRole('list', {
          name: 'What we keep, why, on what basis and for how long',
        }),
      )
      await shows(full.getByText(/Tourism Act, Art. 116/))
      await shows(full.getByText(/Our processors are Railway/))
      await shows(full.getByText(/Commission for Personal Data Protection/))
      // The retention lines come from the settings (the defaults here: 732 and 90 days).
      await shows(full.getByText('Kept: 3 months after check-out'))
      await shows(full.getByText('Kept: 2 years after check-out').first())
      await expectAxeClean(page)
      await shot(page, `${tag}-1b-full-notice`)
      await full.getByRole('button', { name: 'Back to check-in' }).click()
      await start(page)

      // Citizenship first: nothing else is asked before it.
      await hasCount(page.getByLabel('First name'), 0)
      await labelled(page, 'Citizenship').selectOption('DE')
      await shows(page.getByLabel('First name'))
      await hasCount(page.getByLabel(/ЕГН/), 0)
      await hasCount(page.getByLabel("Father's name"), 0)

      await fillForeignCard(page, FAKE_DE)
      await waitForDraftSaved(page)
      // Nothing to share before the lead guest's card is saved.
      await hasCount(page.getByRole('button', { name: 'Share the link' }), 0)
      await shot(page, `${tag}-2-card`)
      await expectAxeClean(page)

      // A reload loses nothing: the draft comes back from the server.
      await page.reload()
      await hydrated(page)
      await hasValue(labelled(page, 'First name'), FAKE_DE.firstName)
      await toDocument(page)
      await hasValue(labelled(page, 'Document number'), FAKE_DE.documentNumber)

      await page.getByRole('button', { name: 'Save guest' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
      await shows(page.getByText('Guests missing: 1'))
      await shows(
        page.getByText(
          'Share only with people staying with you. The link opens your stay.',
        ),
      )
      await shareByCopy(v.page, v.context, token)
      await shot(page, `${tag}-3-guests`)
      await expectAxeClean(page)

      await page.getByRole('button', { name: 'Continue' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))
      await shows(page.getByText('Version 4'))
      await shows(page.getByText('Please leave the keys inside.'))
      // Required: not accepted yet.
      await page.getByRole('button', { name: 'Continue' }).click()
      await shows(page.getByText('Accept the house rules to continue.'))
      await shot(page, `${tag}-4-rules`)
      await expectAxeClean(page)
      await page
        .getByLabel('I have read the house rules and I accept them')
        .check()
      await page.getByRole('button', { name: 'Continue' }).click()

      // The notice is not repeated: this step asks the lead guest to tell the others, with the notice closed.
      await shows(
        page.getByRole('heading', { level: 2, name: 'Tell the other guests' }),
      )
      await expect
        .poll(
          () =>
            page
              .getByText(/The controller is/)
              .first()
              .isVisible(),
          {
            timeout: SHOW_MS,
          },
        )
        .toBe(false)
      await shot(page, `${tag}-5-privacy`)
      await expectAxeClean(page)
      await page
        .getByLabel('I have told the other guests about this notice')
        .check()
      await page.getByRole('button', { name: 'Continue' }).click()

      await shows(
        page.getByRole('heading', { level: 2, name: 'Review and submit' }),
      )
      await shot(page, `${tag}-6-review`)
      await expectAxeClean(page)
      await page.getByRole('button', { name: 'Submit check-in' }).click()

      await shows(page.getByText('Check-in complete').first())
      // The way on is the door code's page, as the main action; the stay's home is the second one.
      const toAccess = page.getByRole('link', {
        name: 'Door code and how to get in',
      })
      expect(await toAccess.getAttribute('href')).toBe(
        `/s/${token}/access?lang=en`,
      )
      expect(await toAccess.getAttribute('class')).toContain(
        'ui-button--primary',
      )
      const toStay = page.getByRole('link', { name: 'Back to your stay' })
      expect(await toStay.getAttribute('href')).toBe(`/s/${token}?lang=en`)
      expect(await toStay.getAttribute('class')).toContain(
        'ui-button--secondary',
      )
      await shot(page, `${tag}-7-done`)
      await expectAxeClean(page)
      const body = await page.locator('body').innerText()
      expect(body).toContain(`${FAKE_DE.firstName} ${FAKE_DE.lastName}`)
      for (const secret of [
        FAKE_DE.birthDate,
        FAKE_DE.documentNumber,
        FAKE_DE.documentIssuedOn,
      ])
        expect(body).not.toContain(secret)

      // Opening the page again shows names and the complete mark only, with nothing to edit.
      await page.reload()
      await hydrated(page)
      await shows(page.getByText('Check-in complete').first())
      expect(await page.locator('body').innerText()).not.toContain(
        FAKE_DE.documentNumber,
      )
      await hasCount(page.getByLabel('Document number'), 0)

      const status = await db.execute<{ status: string; version: number }>(
        sql`select status, house_rules_version as version from check_in where stay_id = ${stayId}`,
      )
      expect(status.rows[0]).toMatchObject({ status: 'completed', version: 4 })
      await expectClean(v)
      await v.context.close()
    },
  )

  test('a guest added later gets their own arrival day, and only names show afterwards', async () => {
    const { token } = await stayWithLink({ numAdult: 2 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page
      .getByLabel('I have read the house rules and I accept them')
      .check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Submit check-in' }).click()
    await shows(page.getByText('Check-in complete').first())
    await shows(page.getByText('Guests missing: 1'))

    await page.getByRole('button', { name: 'Add a guest' }).click()
    await fillForeignCard(page, FAKE_LATE)
    await labelled(page, 'Arrives on').fill(MIDDLE)
    await shot(page, 'check-in-en-320-8-late-guest')
    await expectAxeClean(page)
    await page.getByRole('button', { name: 'Save guest' }).click()

    await shows(page.getByText(`${FAKE_LATE.firstName} ${FAKE_LATE.lastName}`))
    await hasCount(page.getByText('Guests missing'), 0)
    await shot(page, 'check-in-en-320-9-done-two-guests')
    expect(await page.locator('body').innerText()).not.toContain(
      FAKE_LATE.documentNumber,
    )
    await expectClean(v)
    await v.context.close()
  })

  test('another guest who opens the link later reads the privacy notice before the first field', async () => {
    const { token } = await stayWithLink({ numAdult: 2 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await shows(page.getByRole('button', { name: 'Continue' }))
    await page.reload()

    await page.getByRole('button', { name: 'Add a guest' }).click()

    await shows(
      page.getByRole('heading', { level: 3, name: 'How we use your data' }),
    )
    expect(await noticeBeforeCitizenship(page)).toBe(true)
    await expectClean(v)
    await v.context.close()
  })

  test('a draft started on another phone opens on the card, with the privacy notice above it', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const first = await visit(`/s/${token}/check-in?lang=en`, 320)
    await fillForeignCard(first.page, FAKE_DE)
    await waitForDraftSaved(first.page)
    await first.context.close()

    // A second browser context is a second phone: nothing of the first screen was ever shown here.
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await hasValue(labelled(page, 'First name'), FAKE_DE.firstName)
    await hasCount(page.getByRole('button', { name: 'Start', exact: true }), 0)
    await shows(
      page.getByRole('heading', { level: 3, name: 'How we use your data' }),
    )
    expect(await noticeBeforeCitizenship(page)).toBe(true)
    await shot(page, 'check-in-en-320-resumed-draft')
    await expectAxeClean(page)
    await expectClean(v)
    await v.context.close()
  })

  test('on a phone the tab bar gives way during check-in and Exit leads back home', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await start(page)
    await shows(labelled(page, 'Citizenship'))
    await expect
      .poll(() => page.locator('.ui-shell__nav').isVisible())
      .toBe(false)
    const exit = page.getByRole('link', { name: 'Exit', exact: true })
    await shows(exit)
    await settled(page)
    await exit.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/s/${token}`)
    await shows(page.locator('.ui-shell__nav'))
    await expectClean(v)
    await v.context.close()
  })

  test('Save guest names the fields that need attention and moves focus to the list', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await start(page)
    await labelled(page, 'Citizenship').selectOption('DE')
    await labelled(page, 'First name').fill('Testa')
    await toDocument(page)
    await page.getByRole('button', { name: 'Save guest' }).click()
    const summary = page.getByText('Please check these fields:')
    await shows(summary)
    // Draft errors may appear while the save is still busy. The final result moves focus here.
    await expect
      .poll(() => page.locator('.check-in-summary:focus').count())
      .toBe(1)
    await shows(page.getByRole('link', { name: 'Last name' }))
    await shows(page.getByText('This is needed.').first())
    await shot(page, 'check-in-en-320-errors')
    await expectAxeClean(page)
    // The radio field's link opens the screen it is on and lands on its first radio.
    await page.getByRole('link', { name: 'Sex as in the document' }).click()
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
      .toBe('guest-lead-sex')
    await v.context.close()
  })
})
