// The online check-in page in Chromium against the production build: a Bulgarian citizen in Bulgarian, a minor, a link
// that cannot be used, the failure limit, keyboard use and the step kept in the address. Only made-up people.
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { GUEST_FUNCTION_IDS } from '#/server/guest/function-ids'
import { addDays } from '#/shared/sofia-time'
import { hydrated } from '../support/page-helpers'
import {
  server,
  TODAY,
  FAKE_DE,
  FAKE_BG,
  stayWithLink,
  visit,
  shot,
  labelled,
  chooseSex,
  shows,
  hasCount,
  hasValue,
  expectAxeClean,
  expectClean,
  tabTo,
  start,
  toDocument,
  fillForeignCard,
  WORDS,
  reachRules,
  startSuite,
  endSuite,
} from './guest-check-in.test-support'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'

beforeAll(() => startSuite(BOOKING_ID_START.guestCheckInVariants))
afterAll(endSuite)

describe('a Bulgarian citizen in Bulgarian', () => {
  test.each([320, 1440])(
    'asks for Cyrillic names and the ЕГН, warns softly, and still saves at %i px',
    async (width) => {
      const { token } = await stayWithLink()
      const v = await visit(`/s/${token}/check-in?lang=bg`, width)
      const { page } = v
      const tag = `check-in-bg-${width}`
      await shows(
        page.getByRole('heading', { level: 1, name: 'Онлайн настаняване' }),
      )
      // The start screen and the full notice in Bulgarian, where the words run longer.
      await shows(
        page.getByRole('heading', { level: 2, name: 'Преди да започнете' }),
      )
      await shot(page, `${tag}-0-start`)
      await expectAxeClean(page)
      await page
        .getByRole('button', { name: 'Прочетете пълното уведомление' })
        .click()
      const full = page.getByRole('dialog', {
        name: 'Уведомление за поверителност',
      })
      await shows(full.getByText(/Обработващи данни са Railway/))
      await expectAxeClean(page)
      await shot(page, `${tag}-0b-full-notice`)
      await full
        .getByRole('button', { name: 'Назад към регистрацията' })
        .click()
      await start(page, 'Започнете')
      await labelled(page, 'Гражданство').selectOption('BG')
      await shows(page.getByLabel('Бащино име'))
      await shows(page.getByLabel('ЕГН'))
      await labelled(page, 'Собствено име').fill(FAKE_BG.firstName)
      // The father's name is left empty on purpose: a soft warning, never a block.
      await labelled(page, 'Фамилия').fill(FAKE_BG.lastName)
      await labelled(page, 'Дата на раждане').fill(FAKE_BG.birthDate)
      await chooseSex(page, 'Мъж')
      await labelled(page, 'ЕГН').fill(FAKE_BG.egn)
      await page.getByLabel('Бащино име').focus()
      await labelled(page, 'Фамилия').focus()
      await shows(page.getByText('Това ЕГН изглежда сгрешено. Проверете го.'))
      await shows(
        page.getByText('Оставили сте това празно. Проверете документа.'),
      )
      await shot(page, `${tag}-1-warnings`)
      await expectAxeClean(page)

      await toDocument(page, 'Напред')
      await labelled(page, 'Вид документ').selectOption('ICA')
      await labelled(page, 'Номер на документа').fill(FAKE_BG.documentNumber)
      await labelled(page, 'Дата на издаване').fill(FAKE_BG.documentIssuedOn)
      await shot(page, `${tag}-1b-document`)
      await expectAxeClean(page)

      await page.getByRole('button', { name: 'Запази госта' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'Други гости' }))
      await shows(page.getByRole('button', { name: 'Споделете връзката' }))
      await shows(page.getByText(/Споделяйте само с хората/))
      await shot(page, `${tag}-2-guests`)
      await expectAxeClean(page)
      await expectClean(v)
      await v.context.close()
    },
  )

  test('Latin names for a Bulgarian are refused with a Bulgarian message', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=bg`, 320)
    const { page } = v
    await start(page, 'Започнете')
    await labelled(page, 'Гражданство').selectOption('BG')
    await labelled(page, 'Собствено име').fill('Test')
    await labelled(page, 'Фамилия').focus()
    await shows(page.getByText('Пишете това с кирилица.'))
    await v.context.close()
  })
})

describe('a minor', () => {
  test('a child under 18 can be saved with no document', async () => {
    const { token } = await stayWithLink({ numAdult: 1, numChild: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await page.getByRole('button', { name: 'Add a guest' }).click()
    const born = addDays(TODAY, -365 * 8)
    await labelled(page, 'Citizenship').selectOption('DE')
    await labelled(page, 'First name').fill('Kid')
    await labelled(page, 'Last name').fill('Beispiel')
    await labelled(page, 'Date of birth').fill(born)
    await chooseSex(page, 'Male')
    await toDocument(page)
    await shows(page.getByText(/Not needed for a guest under 18/))
    // A type chosen and cleared again takes the suggested issuing country with it.
    await labelled(page, 'Document type').selectOption('PAS')
    await hasValue(labelled(page, 'Issuing country'), 'DE')
    await labelled(page, 'Document type').selectOption('')
    await hasValue(labelled(page, 'Issuing country'), '')
    await page.getByRole('button', { name: 'Save guest' }).click()
    // Saved: the card closes and the list shows both guests as saved, the child by name.
    await shows(page.getByText('Kid Beispiel'))
    await hasCount(page.getByText('Saved', { exact: true }), 2)
    await hasCount(page.getByText('Guests missing'), 0)
    await hasCount(page.getByLabel('Citizenship'), 0)
    await v.context.close()
  })
})

describe('a link that cannot be used', () => {
  test.each([
    ['an unknown link', `/s/${'A'.repeat(43)}/check-in`],
    ['a malformed link', '/s/not-a-token/check-in'],
  ])('%s shows one generic page', async (_name, path) => {
    const v = await visit(path, 320, 404)
    await shows(
      v.page.getByRole('heading', { name: 'This page is not available' }),
    )
    await hasCount(v.page.getByLabel('Citizenship'), 0)
    await expectAxeClean(v.page)
    await shot(v.page, 'check-in-unavailable-320')
    await v.context.close()
  })
})

describe('the failure limit (decision 121)', () => {
  test('one load of a dead check-in link counts as one failure', async () => {
    const { token } = await stayWithLink()
    // An address of its own (the limiter counts per address), so no other test shares its count.
    const load = async (path: string): Promise<number> =>
      (
        await fetch(`${server.url}${path}`, {
          headers: { 'x-real-ip': '203.0.113.121' },
        })
      ).status
    const dead = `/s/${'B'.repeat(43)}/check-in`
    for (let loads = 0; loads < 9; loads += 1)
      expect(await load(dead)).toBe(404)
    // Nine refused loads are nine failures, one under the limit of ten: a live link still opens.
    expect(await load(`/s/${token}/check-in`)).toBe(200)
    // The tenth reaches the limit; then every link that does not open is refused for this address (direct calls
    // included), with 429 (test/e2e/guest-contact-offline.e2e.test.ts). A live link still opens.
    expect(await load(dead)).toBe(404)
    expect(await load(dead)).toBe(429)
    expect(await load(`/s/${token}/check-in`)).toBe(200)
  })
})

describe('keyboard', () => {
  test('the card can be filled and saved with the keyboard alone', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await start(page)
    await tabTo(page, 'citizenship')
    await page.keyboard.type('Germany')
    await hasValue(labelled(page, 'Citizenship'), 'DE')
    await tabTo(page, 'firstName')
    await page.keyboard.type(FAKE_DE.firstName)
    await tabTo(page, 'lastName')
    await page.keyboard.type(FAKE_DE.lastName)
    await tabTo(page, 'birthDate')
    // Day equal to month: the native date field orders its parts by the browser's own locale (day first on a
    // British Mac, month first on Linux CI whatever the context locale), so only such a date types the same in both.
    await page.keyboard.type('05051990')
    await tabTo(page, 'sex')
    await page.keyboard.press('Space')
    await hasValue(labelled(page, 'Date of birth'), '1990-05-05')
    await tabTo(page, 'Continue')
    await page.keyboard.press('Enter')
    // The new screen's title has focus, so the next Tab reaches its first field.
    await tabTo(page, 'documentType')
    await page.keyboard.type('Passport')
    await tabTo(page, 'documentNumber')
    await page.keyboard.type(FAKE_DE.documentNumber)
    await tabTo(page, 'documentIssuedOn')
    await page.keyboard.type('03032021')
    await hasValue(labelled(page, 'Date of issue'), '2021-03-03')
    await hasValue(labelled(page, 'Issuing country'), 'DE')
    await tabTo(page, 'Save guest')
    await page.keyboard.press('Enter')
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await shows(page.getByText('Guests missing: 1'))
    await v.context.close()
  })

  test('after a step change focus moves to the new heading', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.textContent.trim() ?? ''),
      )
      .toBe('Other guests')
    await v.context.close()
  })
})

describe('the step in the address', () => {
  const stepInAddress = (page: Page): string | null =>
    new URL(page.url()).searchParams.get('step')
  const SHELL_FN =
    GUEST_FUNCTION_IDS[
      'src/server/guest/shell.ts--getGuestShell_createServerFn_handler'
    ]
  const FORM_READ_FN =
    GUEST_FUNCTION_IDS[
      'src/server/guest/check-in.ts--getCheckInForm_createServerFn_handler'
    ]

  test('Back goes to the step before, a reload stays on the step, and a language switch keeps it', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')
    expect(stepInAddress(page)).toBe('rules')

    await page.reload()
    await hydrated(page)
    await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))

    await page.goBack()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    expect(stepInAddress(page)).toBe('guests')
    await page.goForward()
    await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))

    await page.getByRole('link', { name: 'Български' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Правила за дома' }),
    )
    expect(stepInAddress(page)).toBe('rules')
    await expectClean(v)
    await v.context.close()
  })

  test('Back after the lead card goes to the saved card, never to the same screen again', async () => {
    const { token } = await stayWithLink({ numAdult: 2 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))

    await page.goBack()
    await shows(page.getByRole('heading', { level: 2, name: 'Your details' }))
    await shows(page.getByText('Your details are saved.'))
    expect(stepInAddress(page)).toBe('you')
    await page.goForward()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))

    // A guest who comes back opens on the other guests; Back from the step after it returns there.
    await page.goto(`${server.url}/s/${token}/check-in?lang=en`)
    await hydrated(page)
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))
    await page.goBack()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await expectClean(v)
    await v.context.close()
  })

  test('the page Back button and the phone Back button agree', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')

    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    // The page's Back stepped back through the history, so the phone's Back goes on to the step before it.
    await page.goBack()
    await shows(page.getByRole('heading', { level: 2, name: 'Your details' }))
    expect(stepInAddress(page)).toBe('you')
    await expectClean(v)
    await v.context.close()
  })

  test('moving between steps does not open the link again, and a failed link check cannot interrupt the check-in', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    const shellCalls: Array<string> = []
    page.on('request', (request) => {
      if (request.url().includes(`/_serverFn/${SHELL_FN}`))
        shellCalls.push(request.url())
    })
    await reachRules(page, 'en')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await page.goBack()
    await shows(page.getByRole('heading', { level: 2, name: 'Your details' }))
    await page.goForward()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    expect(shellCalls).toEqual([])

    // The link check fails from here on (a dropped connection): the steps still move.
    await page.route(`**/_serverFn/${SHELL_FN}**`, (route) => route.abort())
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))
    await page.getByLabel(WORDS.en.accept).check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Tell the other guests' }),
    )
    expect(shellCalls).toEqual([])
    await v.context.close()
  })

  test('a lead card saved whose re-read failed says it is saved and offers a reload', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.route(`**/_serverFn/${FORM_READ_FN}**`, (route) => route.abort())
    await page.getByRole('button', { name: 'Save guest' }).click()
    await shows(page.getByText('Saved. Reload to continue.'))
    await page.unroute(`**/_serverFn/${FORM_READ_FN}**`)
    await page.getByRole('button', { name: 'Reload the page' }).click()
    await hydrated(page)
    await shows(page.getByText('Your details are saved.'))
    await v.context.close()
  })

  test('a step asked for before the steps ahead of it are done opens the first one not done', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en&step=review`, 320)
    const { page } = v
    // Nothing saved yet: the start screen of the lead guest's part.
    await shows(page.getByRole('button', { name: 'Start', exact: true }))
    await hasCount(
      page.getByRole('heading', { level: 2, name: 'Review and submit' }),
      0,
    )
    await v.context.close()
  })

  test('when the re-read after submitting fails, the page reloads and shows the check-in complete', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')
    await page.getByLabel(WORDS.en.accept).check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Tell the other guests' }),
    )
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Review and submit' }),
    )

    await page.route(`**/_serverFn/${FORM_READ_FN}**`, (route) => route.abort())
    await page.getByRole('button', { name: 'Submit check-in' }).click()
    await shows(page.getByText('Check-in complete').first())
    await v.context.close()
  })
})
