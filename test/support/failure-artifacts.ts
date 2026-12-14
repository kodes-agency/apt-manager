// Keeps a screenshot of every page the failing test had open, and a Playwright trace of its browser contexts, when an
// end-to-end test fails, in test-results/e2e-failures/ (CI uploads that folder). Registered for every e2e file by
// vitest.e2e.config.ts, so the test files themselves need no change: it wraps `chromium.launch()` and friends from the
// `playwright` package, and the browsers they return, to learn which contexts exist.
//
// A context belongs to the test that was running when it was made, and only that test's failure saves it: tests close
// their contexts at the end of the body, so a failed test leaves its own open, and a later failure must not save
// those under its name. A context made outside any test (a `beforeAll`) is shared, and every failure in its file
// saves it. Saving a trace stops its recording, so a shared context starts a fresh one straight after: the next
// failure in the file gets a trace of what happened since the last one.
//
// Traces are recorded only in CI, or locally with E2E_TRACE=1: recording them (DOM snapshots and a screencast) slows
// every test, and a trace is thrown away when a passing test closes its context. Screenshots cost nothing until a test
// fails, so they are always kept. Open the zip files with `pnpm exec playwright show-trace <file>`.
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import type { Browser, BrowserContext, BrowserType } from 'playwright'
import { afterEach, beforeEach, onTestFailed } from 'vitest'

const ARTIFACT_DIR = join('test-results', 'e2e-failures')
const RECORD_TRACES =
  process.env.CI !== undefined || process.env.E2E_TRACE === '1'

/** Each open context, and the id of the test that made it (undefined: made outside any test, so shared). */
const openContexts = new Map<BrowserContext, string | undefined>()
let runningTestId: string | undefined

/** Tracing is a debugging aid: if it cannot start, the test still runs. */
async function startTracing(context: BrowserContext): Promise<void> {
  await context.tracing
    .start({ screenshots: true, snapshots: true })
    .catch(() => undefined)
}

async function track(context: BrowserContext): Promise<void> {
  openContexts.set(context, runningTestId)
  context.once('close', () => openContexts.delete(context))
  if (RECORD_TRACES) await startTracing(context)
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
  // The Linux headless shell intermittently crashes between contexts. Use Playwright's
  // bundled full Chromium in headless mode, preserving any explicit launch options.
  const useFullChromium = type === chromium && process.platform === 'linux'
  type.launch = async (options) =>
    watch(
      await launch(
        useFullChromium ? { channel: 'chromium', ...options } : options,
      ),
    )
}

/** A file name part: letters, digits and dashes only. */
const slug = (text: string): string =>
  text
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)

async function saveArtifacts(prefix: string, testId: string): Promise<void> {
  const mine = [...openContexts].filter(
    ([, owner]) => owner === undefined || owner === testId,
  )
  if (mine.length === 0) return
  await mkdir(ARTIFACT_DIR, { recursive: true })
  let contextNumber = 0
  for (const [context, owner] of mine) {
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
    if (RECORD_TRACES) {
      await context.tracing
        .stop({ path: join(ARTIFACT_DIR, `${name}-trace.zip`) })
        .catch(() => undefined)
      // A shared context serves the file's later tests: keep recording for their failures.
      if (owner === undefined) await startTracing(context)
    }
    // Handled: a later failure must not save this test's context again (a shared one stays, its tests still use it).
    if (owner !== undefined) openContexts.delete(context)
  }
}

for (const type of [chromium, firefox, webkit]) watchLaunches(type)

beforeEach(({ task }) => {
  runningTestId = task.id
  const prefix = `${slug(basename(task.file.name))}--${slug(task.name)}`
  onTestFailed(() => saveArtifacts(prefix, task.id))
})

afterEach(() => {
  runningTestId = undefined
})
