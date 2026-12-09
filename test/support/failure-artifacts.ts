// Keeps a screenshot of every open page and a Playwright trace of every open browser context when an end-to-end test
// fails, in test-results/e2e-failures/ (CI uploads that folder). Registered for every e2e file by vitest.e2e.config.ts,
// so the test files themselves need no change: it wraps `chromium.launch()` and friends from the `playwright` package,
// and the browsers they return, to learn which contexts exist.
//
// Tracing runs for the whole test and costs a little time; a passing test throws its trace away when its context
// closes. Open the zip files with `pnpm exec playwright show-trace <file>`.
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import type { Browser, BrowserContext, BrowserType } from 'playwright'
import { beforeEach, onTestFailed } from 'vitest'

const ARTIFACT_DIR = join('test-results', 'e2e-failures')

const openContexts = new Set<BrowserContext>()

async function track(context: BrowserContext): Promise<void> {
  openContexts.add(context)
  context.once('close', () => openContexts.delete(context))
  // Tracing is a debugging aid: if it cannot start, the test still runs.
  await context.tracing
    .start({ screenshots: true, snapshots: true })
    .catch(() => undefined)
}

function watch(browser: Browser): Browser {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options) => {
    const context = await newContext(options)
    await track(context)
    return context
  }
  return browser
}

function watchLaunches(type: BrowserType): void {
  const launch = type.launch.bind(type)
  type.launch = async (options) => watch(await launch(options))
}

/** A file name part: letters, digits and dashes only. */
const slug = (text: string): string =>
  text
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)

async function saveArtifacts(prefix: string): Promise<void> {
  if (openContexts.size === 0) return
  await mkdir(ARTIFACT_DIR, { recursive: true })
  let contextNumber = 0
  for (const context of openContexts) {
    contextNumber += 1
    const name = `${prefix}-${contextNumber}`
    const pages = context.pages()
    for (const [pageNumber, page] of pages.entries()) {
      await page
        .screenshot({
          path: join(ARTIFACT_DIR, `${name}-${pageNumber + 1}.png`),
          fullPage: true,
        })
        .catch(() => undefined)
    }
    await context.tracing
      .stop({ path: join(ARTIFACT_DIR, `${name}-trace.zip`) })
      .catch(() => undefined)
  }
}

for (const type of [chromium, firefox, webkit]) watchLaunches(type)

beforeEach(({ task }) => {
  const prefix = `${slug(basename(task.file.name))}--${slug(task.name)}`
  onTestFailed(() => saveArtifacts(prefix))
})
