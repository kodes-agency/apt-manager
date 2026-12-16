// The guest access page (/s/<token>/access) in Chromium against the production build: the door code and its banner,
// "Code not working?" with the night contact and the lockbox fallback, and how both follow the clock. No CSP violation,
// no sideways scroll and no WCAG 2.2 AA problem (axe).
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { serverFnId } from '../support/app-server'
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
  seedPoint,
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

  test('a shared entrance and the private door stay distinct after advance check-in and expire together', async () => {
    const entranceCode = '0294#'
    const entrance = await seedPoint({
      apartmentId: null,
      name: 'Main door',
      kind: 'building_entrance',
      method: 'static_code',
      showFrom: 'after_check_in',
      staticCode: entranceCode,
      instructions: {
        en: 'Use the street entrance.',
        bg: 'Влезте откъм улицата.',
      },
      sortOrder: 0,
    })
    try {
      const before = await visit(path(beforeArrival, '/access'), 390)
      expect(await pageText(before.page)).not.toContain('Main door')
      expect(await before.page.locator('.ui-door-code').count()).toBe(0)
      await before.context.close()

      const stay = await seedStay({
        arrivalIn: 1,
        departureIn: 3,
        checkedIn: true,
      })
      await seedGrant({
        stayId: stay.stayId,
        accessPointId: doorPoint,
        pin: DOOR_CODE,
      })
      const visitor = await visit(path(stay, '/access'), 390, {
        clockAt: new Date(),
      })
      const { page } = visitor
      try {
        const cards = page.locator('.ui-door-code')
        expect(await cards.count()).toBe(2)
        await expect(page.getByText('2 door codes')).toBeVisible()
        await expect(
          page.getByText('Save all your codes on your phone'),
        ).toBeVisible()
        expect(await cards.locator('h2').allTextContents()).toEqual([
          'Main door',
          'Apartment door',
        ])
        expect(
          (await cards.locator('.ui-door-code__groups').allInnerTexts()).map(
            (s) => s.replace(/\s/g, ''),
          ),
        ).toEqual([entranceCode, DOOR_CODE])
        await expect(page.getByText('Use the street entrance.')).toBeVisible()
        await expectClean(visitor)
        await shot(page, 's1-access-both-390')
        // Showing and then clearing the copy message must not move the next door.
        const height = () =>
          cards.first().evaluate((el) => el.getBoundingClientRect().height)
        const restingHeight = await height()
        const firstCard = cards.first()
        await visitor.context.grantPermissions(['clipboard-write'])
        await firstCard.getByRole('button', { name: 'Copy the code' }).click()
        await expect(
          firstCard.getByText('Copied', { exact: true }),
        ).toBeVisible()
        expect(await height()).toBe(restingHeight)
        await page.clock.fastForward(4100)
        await expect
          .poll(() => firstCard.getByText('Copied', { exact: true }).count())
          .toBe(0)
        expect(await height()).toBe(restingHeight)
        await page.clock.fastForward(
          sofiaWallTime(inDays(3), '11:01').getTime() - Date.now(),
        )
        await expect.poll(() => cards.count()).toBe(0)
        expect(await page.getByText('2 door codes').count()).toBe(0)
      } finally {
        await visitor.context.close()
      }
    } finally {
      await db.execute(sql`delete from access_point where id = ${entrance}`)
    }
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
    // Let the report through, but keep the subsequent access read in flight.
    const read = `**/_serverFn/${await serverFnId('getGuestAccess')}**`
    let release!: () => void
    const waitingForAccess = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(read, async (route) => {
      await waitingForAccess
      await route.continue()
    })
    try {
      await Promise.all([
        page.waitForRequest(read, { timeout: 5000 }),
        dialog
          .getByRole('button', {
            name: 'Tell the host and check for another way in',
          })
          .click(),
      ])
      await expect(dialog.getByText('The host has been told.')).toBeVisible()
      await expect(dialog.getByText(NIGHT_PHONE)).toBeVisible()
      await expect(
        dialog.getByRole('button', { name: /Checking for another way/ }),
      ).toHaveAttribute('aria-busy', 'true')
      expect(
        await dialog
          .getByRole('button', { name: 'Show the backup code', exact: true })
          .count(),
      ).toBe(0)
    } finally {
      release()
    }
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
      .getByRole('button', {
        name: 'Tell the host and check for another way in',
      })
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

  test.each(['en', 'bg'] as const)(
    'instructions are usable while a code is pending and retrying a failed read never resends the report (%s)',
    async (lang) => {
      const bg = lang === 'bg'
      const instructions = {
        en: 'Use the side entrance.',
        bg: 'Използвайте страничния вход.',
      }
      const point = await seedPoint({
        name: 'Side entrance',
        kind: 'other',
        method: 'instructions',
        role: 'fallback',
        instructions,
        sortOrder: 20,
      })
      await db.execute(
        sql`update access_point set active = false where role = 'fallback' and method = 'static_code'`,
      )
      try {
        // After the grace period the server automatically shows the fallback. On a reload its
        // reason changes to "shown before", but it is still the only way in until the code arrives.
        const pending = await seedStay({
          arrivalIn: -1,
          departureIn: 2,
          checkedIn: true,
        })
        await db.execute(
          sql`update check_in set completed_at = now() - interval '1 hour' where stay_id = ${pending.stayId}`,
        )
        const waitingForCode = await visit(
          path(pending, `/access?lang=${lang}`),
          320,
        )
        try {
          const section = waitingForCode.page.locator('#backup-code')
          const reason = bg
            ? 'Дотогава използвайте този начин за влизане.'
            : 'Use this way in until it appears.'
          await expect(section.getByText(reason)).toBeVisible()
          await expect(section.getByText(instructions[lang])).toBeVisible()
          await waitingForCode.page.reload()
          await expect(section.getByText(reason)).toBeVisible()
        } finally {
          await waitingForCode.context.close()
        }

        const stay = await seedStay({
          arrivalIn: -1,
          departureIn: 2,
          checkedIn: true,
        })
        await seedGrant({
          stayId: stay.stayId,
          accessPointId: doorPoint,
          pin: DOOR_CODE,
        })
        const { page, context } = await visit(
          path(stay, `/access?lang=${lang}`),
          320,
          { reducedMotion: 'reduce', clockAt: new Date() },
        )
        let release: () => void = () => undefined
        const heldRead = new Promise<void>((resolve) => {
          release = resolve
        })
        try {
          const press = await serverFnId('pressCodeNotWorkingFn')
          let reports = 0
          page.on('request', (request) => {
            if (request.url().includes(`/_serverFn/${press}`)) reports++
          })
          await page.route(
            `**/_serverFn/${await serverFnId('getGuestAccess')}**`,
            async (route) => {
              // Exercise both an interrupted request and a read that never answers.
              if (!bg) await heldRead
              await route.abort()
            },
            { times: 1 },
          )
          await page
            .getByRole('button', {
              name: bg ? 'Кодът не работи?' : 'Code not working?',
            })
            .click()
          const dialog = page.getByRole('dialog')
          await dialog
            .getByRole('button', {
              name: bg ? /Уведоми домакина/ : /Tell the host/,
            })
            .click()
          if (!bg) {
            await expect(
              dialog.getByRole('button', { name: /Checking for another way/ }),
            ).toHaveAttribute('aria-busy', 'true')
            await page.clock.fastForward(12_100)
          }
          const retry = dialog.getByRole('button', {
            name: bg ? /Провери отново/ : /Check again/,
          })
          await expect(retry).toBeVisible()
          release()
          await expect(
            dialog.getByText(
              bg ? 'Домакинът е уведомен.' : 'The host has been told.',
            ),
          ).toBeVisible()
          await expect(dialog.getByText(NIGHT_PHONE)).toBeVisible()
          expect(await page.locator('#backup-code').count()).toBe(0)
          await retry.click()
          const show = dialog.getByRole('button', {
            name: bg
              ? 'Покажи инструкциите за влизане'
              : 'Show entry instructions',
          })
          await expect(show).toBeVisible()
          expect(reports).toBe(1)
          expect(await dialog.innerText()).not.toMatch(
            /backup code|резервния код/i,
          )
          await show.click()
          const backup = page.locator('#backup-code')
          await expect(backup).toBeFocused()
          await expect(backup.getByText(instructions[lang])).toBeVisible()
          expect(await backup.innerText()).not.toMatch(
            /backup code|резервен код/i,
          )
          expect(await backup.locator('.ui-door-code').count()).toBe(0)
        } finally {
          release()
          await context.close()
        }
      } finally {
        await db.execute(sql`delete from access_point where id = ${point}`)
        await db.execute(
          sql`update access_point set active = true where role = 'fallback' and method = 'static_code'`,
        )
      }
    },
  )

  test('a later door confirmation supersedes the earlier backup read', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const grant = await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: DOOR_CODE,
    })
    await db.execute(
      sql`update access_grant set status = 'creating', confirmed_at = null where id = ${grant}`,
    )
    const { page, context } = await visit(path(stay, '/access'), 390, {
      clockAt: new Date(),
      reducedMotion: 'reduce',
    })
    try {
      await expect(page.getByText('Your code is being prepared')).toBeVisible()
      expect(await page.locator('#backup-code').count()).toBe(0)
      await page.getByRole('button', { name: 'Code not working?' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: /Tell the host/ }).click()
      const show = dialog.getByRole('button', { name: 'Show the backup code' })
      await expect(show).toBeVisible()
      // The report refreshed the backup while the door was still being prepared. Now the
      // scheduled poll reloads the route underneath the open dialog with a confirmed keypad.
      await db.execute(
        sql`update access_grant set status = 'confirmed', confirmed_at = now() where id = ${grant}`,
      )
      await page.clock.fastForward(30_100)
      await expect.poll(() => page.locator('.ui-door-code').count()).toBe(2)
      await expect(dialog.getByText('The host has been told.')).toBeVisible()
      await show.click()
      await expect(page.locator('#backup-code')).toBeFocused()
      expect(await page.getByText('Your code is being prepared').count()).toBe(
        0,
      )
    } finally {
      await context.close()
    }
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
      name: 'Tell the host and check for another way in',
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
        name: 'Tell the host and check for another way in',
      }),
    ).toBeVisible()
    expect(await dialog.getByText(/not active yet/).count()).toBe(0)
    await expectClean(visitor)
    await visitor.context.close()
  })
})
