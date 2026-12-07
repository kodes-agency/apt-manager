// Regression test for a failed download of the date model: the first request for eng.traineddata.gz is aborted.
// That scan must still read the MRZ (its date row shows an error), and the next scan must fetch the model again and
// read the date. tesseract.js 7.0.0 marks a language as loaded before its download succeeds, so without a fresh
// worker the date read would stay dead until the page is reloaded.
import { spawn } from 'node:child_process'
import { chromium, webkit } from 'playwright'
import { readIssueRow, waitForIssueRow } from './issue-e2e.mjs'

const PORT = Number(process.env.PORT || 8794)
const SPECIMEN = { path: 'test/specimens/Bulgarian_Identity_card_-_back__2024_.png', issue: '17.06.2024' }
const SCANS = 3

async function scanOnce(page) {
  await page.evaluate(() => { document.getElementById('status').textContent = '' })
  await page.setInputFiles('#library', SPECIMEN.path)
  await page.waitForFunction(() => /Done\.|Something went wrong/.test(document.getElementById('status').textContent), null, { timeout: 120000 })
  const verdict = (await page.locator('#result p.big').first().textContent().catch(() => '')) || ''
  await waitForIssueRow(page)
  return { mrzOk: verdict.startsWith('✓'), issue: await readIssueRow(page) }
}

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
const failures = []
try {
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch()
    const page = await browser.newPage()
    let engRequests = 0
    await page.route('**/eng.traineddata.gz', (route) => {
      engRequests += 1
      return engRequests === 1 ? route.abort('failed') : route.continue()
    })
    await page.goto(`http://127.0.0.1:${PORT}/photo.html`)
    const scans = []
    for (let index = 0; index < SCANS; index += 1) scans.push({ ...(await scanOnce(page)), engRequests })
    await browser.close()
    scans.forEach((scan, index) => {
      process.stdout.write(`${browserType.name()} scan ${index + 1}: MRZ ${scan.mrzOk ? 'ok' : 'FAILED'}, date ${scan.issue.date || '—'} ${scan.issue.status}, eng requests so far ${scan.engRequests}\n`)
    })
    const name = browserType.name()
    if (!scans.every((scan) => scan.mrzOk)) failures.push(`${name}: the MRZ must keep reading after the model download failed`)
    if (scans[0].issue.status !== 'error') failures.push(`${name}: the first scan's date row must show the failed model load as 'error'`)
    if (scans[1].engRequests < 2) failures.push(`${name}: the second scan did not fetch the date model again`)
    if (!(scans[1].issue.status === 'verified' && scans[1].issue.date === SPECIMEN.issue)) failures.push(`${name}: the second scan did not read the date`)
    if (!(scans[2].issue.status === 'verified' && scans[2].engRequests === scans[1].engRequests)) failures.push(`${name}: the third scan should reuse the loaded model`)
  }
} finally {
  server.kill()
}
failures.forEach((failure) => process.stdout.write(`FAIL ${failure}\n`))
process.stdout.write(failures.length === 0 ? 'ENGFAIL OK: the date read recovers after a failed model download\n' : '')
if (failures.length > 0) process.exitCode = 1
