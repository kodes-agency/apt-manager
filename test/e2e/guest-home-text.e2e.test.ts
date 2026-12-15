// The guest home page in Chromium against the production build: larger text on a small phone (decision 99; WCAG 1.4.4
// and 1.4.10) and the fonts.
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { updateApartmentWifi } from '#/modules/stays/index.server'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { db } from '../support/guest-pages-seed'
import { A10_ID } from '../support/insert-stay'
import '../support/locator-matchers'
import {
  beforeArrival,
  duringStay,
  visit,
  sidewaysOverflow,
  shot,
  expectClean,
  path,
  startSuite,
  endSuite,
} from './guest-home-access.test-support'

beforeAll(startSuite)
afterAll(endSuite)

/** Buttons whose label box (the width inside the padding) is under 5 of their own font size: the label breaks
 * into a letter or two per line. */
async function crampedButtons(page: Page): Promise<Array<string>> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.ui-button')]
      .filter((button) => button.offsetParent !== null)
      .map((button) => {
        const style = getComputedStyle(button)
        const box =
          button.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight)
        return { text: button.innerText, ems: box / parseFloat(style.fontSize) }
      })
      .filter(({ ems }) => ems < 5)
      .map(({ text, ems }) => `"${text}" ${ems.toFixed(1)}em`),
  )
}

/** Words in the visible tab labels that break across two lines. */
async function splitTabWords(page: Page): Promise<Array<string>> {
  return page.evaluate(() => {
    const links = [
      ...document.querySelectorAll<HTMLElement>('.ui-shell__nav a'),
    ].filter((link) => link.offsetParent !== null)
    return links.flatMap((link) => {
      const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
      const split: Array<string> = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          const tops = new Set(
            [...range.getClientRects()].map((rect) => Math.round(rect.top)),
          )
          if (tops.size > 1) split.push(word[0])
        }
      }
      return split
    })
  })
}

describe('larger text on a small phone (decision 99; WCAG 1.4.4 and 1.4.10)', () => {
  test('a 320 px phone with double text keeps a dense Wi-Fi code large enough to scan', async () => {
    const cipher = createFieldCipher(
      keyRingFromEnv({ DATA_KEY_V1: inject('dataKeyV1') }),
    )
    const wifi = {
      network: 'S'.repeat(32),
      password: 'abcdefghij'.repeat(6) + ';<&',
    }
    expect((await updateApartmentWifi(db, cipher, A10_ID, wifi)).ok).toBe(true)
    const visitor = await visit(path(duringStay, '?lang=bg'), 320, {
      reducedMotion: 'reduce',
    })
    const { page } = visitor
    try {
      await page.evaluate(() =>
        document.documentElement.style.setProperty(
          'font-size',
          '200%',
          'important',
        ),
      )
      await page.getByRole('button', { name: 'Покажи паролата' }).click()
      await expect(page.getByText(wifi.password)).toBeVisible()
      await expectClean(visitor)
      await page.getByRole('button', { name: 'Покажи QR код' }).click()
      const dialog = page.getByRole('dialog')
      const qr = dialog.getByRole('img', { name: 'QR код за Wi-Fi' })
      await expect(qr).toBeVisible()
      // The SVG's view box uses one unit per QR module, including the blank margin.
      // At less than three pixels per module this fixture did not decode at 1x.
      const pixelsPerModule = await qr.evaluate(
        (svg: SVGSVGElement) =>
          svg.getBoundingClientRect().width / svg.viewBox.baseVal.width,
      )
      expect(pixelsPerModule).toBeGreaterThanOrEqual(4)
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBe(0)
      await expectClean(visitor)
    } finally {
      await visitor.context.close()
      await updateApartmentWifi(db, cipher, A10_ID, null)
    }
  })

  test.each(
    (['bg', 'en'] as const).flatMap((lang) =>
      [
        { name: 'home', rest: '' },
        { name: 'access', rest: '/access' },
        { name: 'check-in', rest: '/check-in' },
      ].map((page) => ({ ...page, lang })),
    ),
  )(
    '$name in $lang at 320 px with the text at 200%: no sideways scroll, room for button labels, whole tab words',
    async ({ name, lang, rest }) => {
      const visitor = await visit(
        path(beforeArrival, `${rest}?lang=${lang}`),
        320,
      )
      const { page } = visitor
      // Through the CSSOM: the page's CSP refuses an added style sheet.
      await page.evaluate(() =>
        document.documentElement.style.setProperty(
          'font-size',
          '200%',
          'important',
        ),
      )
      // The elements that reach past the screen's edge, named in the failure message.
      const over = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth
        return (
          [...document.querySelectorAll('body *')]
            .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
            // Not inside a box that clips it (a table's scroll area).
            .filter((el) => {
              for (let up = el.parentElement; up; up = up.parentElement) {
                if (getComputedStyle(up).overflowX !== 'visible') return false
              }
              return true
            })
            // The innermost ones: the cause, not every box around it.
            .filter(
              (el) =>
                ![...el.children].some(
                  (child) => child.getBoundingClientRect().right > edge + 0.5,
                ),
            )
            .slice(0, 6)
            .map(
              (el) =>
                `${el.tagName}.${el.className} right=${Math.round(el.getBoundingClientRect().right)}`,
            )
        )
      })
      await shot(page, `s1-${name}-${lang}-text-200-320`)
      expect(await sidewaysOverflow(page), over.join('; ')).toBeLessThanOrEqual(
        0,
      )
      // Horizontal space stops growing with the text, so the words keep the room (buttons, card, gutter).
      expect(await crampedButtons(page)).toEqual([])
      // The tab labels stop growing past what fits; the icons and the page heading carry the large text.
      expect(await splitTabWords(page)).toEqual([])
      await visitor.context.close()
    },
  )
})

describe('fonts', () => {
  const preloads = (page: Page): Promise<Array<string>> =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLLinkElement>(
          'link[rel="preload"][as="font"]',
        ),
      ].map((link) => link.href),
    )

  test('a Bulgarian page preloads the Cyrillic text and title fonts, an English one does not', async () => {
    const bg = await visit(path(beforeArrival, '?lang=bg'), 320)
    const cyrillic = (await preloads(bg.page)).filter((href) =>
      href.includes('cyrillic'),
    )
    expect(cyrillic).toHaveLength(2)
    expect(cyrillic.some((href) => href.includes('manrope-cyrillic'))).toBe(
      true,
    )
    expect(
      cyrillic.some((href) => href.includes('cormorant-garamond-cyrillic')),
    ).toBe(true)
    await expectClean(bg)
    await bg.context.close()

    const en = await visit(path(beforeArrival, '?lang=en'), 320)
    expect(
      (await preloads(en.page)).filter((href) => href.includes('cyrillic')),
    ).toEqual([])
    await en.context.close()
  })

  test('the stand-in face before Manrope arrives is about as wide at each weight in use, so the swap barely moves the text', async () => {
    const visitor = await visit(path(beforeArrival, '?lang=bg'), 320)
    const ratios = await visitor.page.evaluate(async () => {
      const samples = [
        'Регистрацията на престоя е задължителна. Направете я преди пристигане и кодът ще се появи.',
        'Check-in is required by law. Do it before you arrive and the door code will appear.',
      ]
      // Text, buttons and headings (800 is drawn with the 700 stand-in).
      const weights = [400, 600, 700, 800]
      // A local() face loads too, though at once: wait for it before measuring.
      await Promise.all(
        samples.flatMap((sample) =>
          weights.map((weight) =>
            document.fonts.load(`${weight} 20px "Manrope Fallback"`, sample),
          ),
        ),
      )
      const width = (
        family: string,
        sample: string,
        weight: number,
      ): number => {
        const span = document.createElement('span')
        span.style.cssText = `font: ${weight} 20px ${family}; white-space: nowrap; position: absolute`
        span.textContent = sample
        document.body.append(span)
        const result = span.getBoundingClientRect().width
        span.remove()
        return result
      }
      // monospace after the stand-in: a missing system face would show as a large difference. Measured inside the
      // Bulgarian page, so Manrope draws its Bulgarian letter forms.
      return samples.flatMap((sample) =>
        weights.map((weight) => ({
          weight,
          ratio:
            width('"Manrope Fallback", monospace', sample, weight) /
            width('Manrope', sample, weight),
        })),
      )
    })
    for (const { weight, ratio } of ratios)
      expect(Math.abs(ratio - 1), `weight ${weight}`).toBeLessThan(0.02)
    await visitor.context.close()
  })
})
