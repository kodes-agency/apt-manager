// The MRZ read-rate benchmark: `pnpm bench:mrz`. Reads the public specimen documents (test/fixtures/specimens) and
// degraded "phone photo" variants of them with the app's own reader (src/modules/mrz/reader.ts) in headless Chromium,
// prints each read and the read rate, and exits 1 below the floor (scripts/mrz-bench/score.ts) or on any misread or
// wrong date of issue. It needs the OCR files in public/ocr and a Chromium from `pnpm exec playwright install`.
// It takes a few minutes: every photo goes through the real OCR, with the scanner's own time budget per photo, so
// run it on an otherwise idle machine. Nothing leaves the machine; no real document is read.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { failures, judge, summarise } from './mrz-bench/score'
import type { Outcome, Reading } from './mrz-bench/score'
import { SPECIMENS, VARIANTS } from './mrz-bench/specimens'
import type { Variant } from './mrz-bench/specimens'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PAGE_PATH = '/scripts/mrz-bench/index.html'
// One photo can take the scanner's whole time budget several times over on a slow machine (its first read also loads
// the OCR engine).
const READ_TIMEOUT_MS = 180_000

const mimeOf = (path: string) =>
  path.endsWith('.png') ? 'image/png' : 'image/jpeg'

async function main(): Promise<number> {
  // A bare Vite server: it compiles the app's TypeScript as the browser asks for it and serves public/ (the OCR
  // files) at the root, like the app does. No app plugins, no database.
  const server = await createServer({
    configFile: false,
    root: ROOT,
    logLevel: 'error',
    resolve: { tsconfigPaths: true },
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      hmr: false,
      watch: null,
    },
  })
  await server.listen()
  const origin = server.resolvedUrls?.local[0]
  if (origin === undefined) throw new Error('The bench server did not start')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(READ_TIMEOUT_MS)
    page.on('pageerror', (error) =>
      process.stderr.write(`page error: ${error.message}\n`),
    )
    await page.goto(new URL(PAGE_PATH, origin).href)
    await page.waitForFunction(() => 'mrzBench' in window)
    const outcomes: Outcome[] = []
    for (const specimen of SPECIMENS) {
      const image = (await readFile(`${ROOT}${specimen.path}`)).toString(
        'base64',
      )
      const variants: ReadonlyArray<Variant | null> = [null, ...VARIANTS]
      for (const variant of variants) {
        const args: [string, string, Variant | null] = [
          image,
          mimeOf(specimen.path),
          variant,
        ]
        const reading: Reading | null = await page.evaluate(
          ([base64, mime, chosen]) => window.mrzBench.run(base64, mime, chosen),
          args,
        )
        const outcome = judge(reading, specimen.expected)
        outcomes.push(outcome)
        const date = outcome.wrongDate ? ' WRONG DATE' : ''
        process.stdout.write(
          `${outcome.verdict.toUpperCase().padEnd(7)} | ${specimen.name} | ${variant?.name ?? 'clean image'}${date}\n`,
        )
      }
    }
    const summary = summarise(outcomes)
    process.stdout.write(
      `\nSCORE ${summary.read}/${summary.total} read correctly (${(summary.rate * 100).toFixed(1)}%)\n` +
        `MISREAD ${summary.misread}, WRONG DATE ${summary.wrongDates}\n`,
    )
    const problems = failures(summary)
    for (const problem of problems) process.stderr.write(`FAIL: ${problem}\n`)
    return problems.length === 0 ? 0 : 1
  } finally {
    await browser.close()
    await server.close()
  }
}

process.exitCode = await main()
