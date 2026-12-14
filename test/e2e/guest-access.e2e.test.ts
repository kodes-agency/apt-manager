// The guest access page (/s/<token>/access) in Chromium against the production build: the door code and its banner,
// "Code not working?" with the night contact and the lockbox fallback, and how both follow the clock. No CSP violation,
// no sideways scroll and no WCAG 2.2 AA problem (axe).
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  DOOR_CODE,
  ENTRANCE_TEXT,
  LOCKBOX_CODE,
  NIGHT_PHONE,
  auditActions,
  countOpenAlerts,
  db,
  inDays,
  seedGrant,
  seedStay,
} from '../support/guest-pages-seed'
import { sofiaWallTime } from '#/shared/sofia-time'
import '../support/locator-matchers'
import {
  server,
  WIDTHS,
  beforeArrival,
  duringStay,
  changedCode,
  waiting,
  doorPoint,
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
