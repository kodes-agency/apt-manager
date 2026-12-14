// The owner's operations pages in Chromium against the production build: the header (navigation, urgent count, job
// health, the no-alert-channel notice) and alerts (acknowledge). Each page at 320 and 1440 px: no CSP violation, no
// console error, no sideways scroll, axe WCAG 2.2 AA. Screenshots go to UI_SCREENS_DIR when it is set. ЕСТИ and
// settings are in admin-ops-esti.e2e.test.ts and admin-ops-settings.e2e.test.ts. Made-up people only.
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { resolveAlertsByDedupeKey } from '#/modules/alerts/index.server'
import { newId } from '#/shared/ids'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import { settled } from '../support/page-helpers'
import {
  db,
  WIDTHS,
  visit,
  expectClean,
  resetOps,
  raise,
  startSuite,
  endSuite,
} from './admin-ops.test-support'

beforeAll(() => startSuite(BOOKING_ID_START.adminOps, '198.51.100.31'))
afterAll(endSuite)

describe('layout', () => {
  beforeAll(resetOps)

  test('shows the navigation, job health and the no-channel notice, and the Security page still works', async () => {
    const a = await raise({ kind: 'times_not_set' }, new Date())
    expect(a.severity).toBe('urgent')
    for (const width of WIDTHS) {
      const v = await visit('/admin/security', width)
      const nav = v.page.getByRole('navigation', { name: 'Admin' })
      // On a phone or tablet the less-used pages are behind "More"; a laptop's rail lists them all.
      const more = nav.getByRole('button', { name: 'More' })
      if (await more.isVisible()) {
        await more.click()
        await expect.poll(() => more.getAttribute('aria-expanded')).toBe('true')
      }
      for (const name of ['Stays', 'Alerts', 'ЕСТИ', 'Settings', 'Security']) {
        await expect
          .poll(() =>
            nav.getByRole('link', { name: new RegExp(`^${name}`) }).count(),
          )
          .toBe(1)
      }
      await expect
        .poll(() => nav.getByRole('link', { name: /Alerts/ }).textContent())
        .toContain('1 urgent open')
      await expect
        .poll(() => v.page.getByText('No alert channel is set up').isVisible())
        .toBe(true)
      await v.page
        .getByText(/^Jobs on time|stale$/)
        .first()
        .click()
      await expect
        .poll(() =>
          v.page
            .getByRole('list', { name: 'Last success of each job' })
            .isVisible(),
        )
        .toBe(true)
      await expectClean(v, `layout-security-${width}`)
      await v.context.close()
    }
  })
})

describe('the More sheet on a phone', () => {
  test('opens from the tab bar, closes on Escape with focus back on the button, and leads to a page', async () => {
    const v = await visit('/admin', 320)
    const nav = v.page.getByRole('navigation', { name: 'Admin' })
    const more = nav.getByRole('button', { name: 'More' })
    const guides = nav.getByRole('link', { name: /^Guides/ })
    expect(await more.getAttribute('aria-expanded')).toBe('false')
    expect(await guides.isVisible()).toBe(false)

    await more.click()
    await expect.poll(() => more.getAttribute('aria-expanded')).toBe('true')
    for (const name of ['Guides', 'Settings', 'Security']) {
      await expect
        .poll(() =>
          nav.getByRole('link', { name: new RegExp(`^${name}`) }).isVisible(),
        )
        .toBe(true)
    }
    await settled(v.page)
    await expectClean(v, 'more-sheet-open-320')

    await v.page.keyboard.press('Escape')
    await expect.poll(() => more.getAttribute('aria-expanded')).toBe('false')
    expect(
      await v.page.evaluate(() =>
        document.activeElement?.classList.contains('ui-shell__more-button'),
      ),
    ).toBe(true)

    await more.click()
    await guides.click()
    await expect
      .poll(() => new URL(v.page.url()).pathname)
      .toBe('/admin/guides')
    await expect.poll(() => more.getAttribute('aria-expanded')).toBe('false')
    await v.context.close()
  })
})

describe('alerts', () => {
  beforeAll(async () => {
    await resetOps()
    const now = new Date()
    const stayId = newId()
    await raise(
      {
        kind: 'code_not_working',
        stay: {
          id: stayId,
          beds24BookingId: 82_000_001,
          apartmentCode: 'A10',
          arrivalOn: sofiaDateOf(now),
          departureOn: addDays(sofiaDateOf(now), 2),
        },
      },
      now,
    )
    await raise({ kind: 'sync_failing', source: 'pull' }, now)
    const old = await raise({ kind: 'sync_failing', source: 'token' }, now)
    await resolveAlertsByDedupeKey(db, old.dedupeKey, now)
  })

  test.each(WIDTHS)(
    'lists open and resolved alerts at %i px',
    async (width) => {
      const v = await visit('/admin/alerts', width)
      const open = v.page.getByRole('list', { name: 'Open alerts' })
      await expect.poll(() => open.getByRole('listitem').count()).toBe(2)
      expect(await open.getByRole('listitem').first().textContent()).toContain(
        'Urgent',
      )
      const resolved = v.page.getByRole('list', { name: 'Resolved alerts' })
      expect(await resolved.getByRole('listitem').count()).toBe(1)
      await expectClean(v, `alerts-${width}`)
      await v.context.close()
    },
  )

  test('acknowledging stops the button and writes the audit entry', async () => {
    const v = await visit('/admin/alerts', 1440)
    await v.page.getByRole('button', { name: 'Acknowledge' }).click()
    await expect
      .poll(() =>
        v.page.getByText('Acknowledged. It will not repeat.').isVisible(),
      )
      .toBe(true)
    await expect
      .poll(() => v.page.getByRole('button', { name: 'Acknowledge' }).count())
      .toBe(0)
    const acked = await db.execute(
      sql`select count(*)::int as n from alert where acknowledged_at is not null`,
    )
    expect(acked.rows[0]?.n).toBe(1)
    const audit = await db.execute(
      sql`select action from audit_log where action = 'alert_acknowledged'`,
    )
    expect(audit.rows).toHaveLength(1)
    await v.context.close()
  })

  test('the owner resolves an event alert; one a check owns clears by itself', async () => {
    const v = await visit('/admin/alerts', 1440)
    const open = v.page.getByRole('list', { name: 'Open alerts' })
    const sync = open.getByRole('listitem').filter({ hasText: /sync/i })
    await expect
      .poll(() => sync.getByText('Clears by itself when fixed.').isVisible())
      .toBe(true)
    expect(await sync.getByRole('button', { name: 'Resolve' }).count()).toBe(0)

    await open.getByRole('button', { name: 'Resolve' }).click()
    await expect.poll(() => open.getByRole('listitem').count()).toBe(1)
    const resolved = v.page.getByRole('list', { name: 'Resolved alerts' })
    await expect.poll(() => resolved.getByRole('listitem').count()).toBe(2)
    const audit = await db.execute(
      sql`select subject_type, details from audit_log where action = 'alert_resolved'`,
    )
    expect(audit.rows).toEqual([
      { subject_type: 'alert', details: { kind: 'code_not_working' } },
    ])
    expect(v.errors).toEqual([])
    await v.context.close()
  })
})
