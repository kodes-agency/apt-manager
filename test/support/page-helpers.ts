// What the browser e2e files share: waiting for hydration, waiting for animations, and collecting page errors. One
// copy, so a change in how the pages hydrate or fail is made once.
import type { Page } from 'playwright'

/**
 * React has marked <main> (clicks and typing are handled) and the web fonts have loaded, so a screenshot or an axe
 * run does not catch a page half way. None of the elements is marked if the page scripts were blocked.
 */
export async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return (
      main !== null &&
      Object.keys(main).some((key) => key.startsWith('__reactFiber$'))
    )
  })
  await page.evaluate(() => document.fonts.ready)
}

/** Running animations have finished: a dialog or sheet still fading in would be read as low contrast or half drawn. */
export async function settled(page: Page): Promise<void> {
  // allSettled: an animation cancelled part-way (a transition interrupted by the next state) rejects `finished`.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((a) => a.finished)),
  )
}

/**
 * The page's console errors and uncaught errors, collected as they happen into the returned array. Console errors
 * whose text matches `ignore` are left out (a 404 that the test provokes on purpose is not a page error).
 */
export function captureErrors(
  page: Page,
  options: { readonly ignore?: RegExp } = {},
): Array<string> {
  const errors: Array<string> = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (options.ignore?.test(message.text())) return
    errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}
