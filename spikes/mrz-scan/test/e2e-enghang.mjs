// Regression test for a stalled download of the date model: the first request for eng.traineddata.gz is never
// answered. That scan must still read the MRZ and its date row must give up ('timeout'); the next scan must then
// read its MRZ without waiting behind the stalled download, fetch the model again and read the date.
import { spawn } from 'node:child_process'
import { chromium, webkit } from 'playwright'
import { readIssueRow, waitForIssueRow } from './issue-e2e.mjs'

const PORT = Number(process.env.PORT || 8795)
const SPECIMEN = { path: 'test/specimens/Bulgarian_Identity_card_-_back__2024_.png', issue: '17.06.2024' }
const SCANS = 2
// Longer than a cold MRZ read and much shorter than "forever": the stalled request is held for the whole test.
const MRZ_WAIT_MS = 30000

async function scanOnce(page) {
  await page.evaluate(() => { document.getElementById('status').textContent = '' })
  await page.setInputFiles('#library', SPECIMEN.path)
  const done = await page
    .waitForFunction(() => /Done\.|Something went wrong/.test(document.getElementById('status').textContent), null, { timeout: MRZ_WAIT_MS })
    .then(() => true, () => false)
  if (!done) return { mrzDone: false, mrzOk: false, issue: { status: 'missing', date: '' } }
  const verdict = (await page.locator('#result p.big').first().textContent().catch(() => '')) || ''
  await waitForIssueRow(page)
  return { mrzDone: true, mrzOk: verdict.startsWith('✓'), issue: await readIssueRow(page) }
}

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
const failures = []
try {
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch()
    const page = await browser.newPage()
    let engRequests = 0
    let releaseStalled = () => {}
    await page.route('**/eng.traineddata.gz', (route) => {
      engRequests += 1
      if (engRequests > 1) return route.continue()
      releaseStalled = () => route.abort('timedout').catch(() => {})
      return undefined
    })
    await page.goto(`http://127.0.0.1:${PORT}/photo.html`)
    const scans = []
    for (let index = 0; index < SCANS; index += 1) scans.push({ ...(await scanOnce(page)), engRequests })
    releaseStalled()
    await browser.close()
    scans.forEach((scan, index) => {
      const mrz = scan.mrzDone ? (scan.mrzOk ? 'ok' : 'FAILED') : `not done within ${MRZ_WAIT_MS / 1000} s`
      process.stdout.write(`${browserType.name()} scan ${index + 1}: MRZ ${mrz}, date ${scan.issue.date || '—'} ${scan.issue.status}, eng requests so far ${scan.engRequests}\n`)
    })
    const name = browserType.name()
    if (!scans[0].mrzOk) failures.push(`${name}: the first scan must read the MRZ while the model download stalls`)
    if (scans[0].issue.status !== 'timeout') failures.push(`${name}: the first scan's date row must give up with 'timeout'`)
    if (!scans[1].mrzOk) failures.push(`${name}: the second scan must read the MRZ instead of waiting behind the stalled download`)
    if (scans[1].engRequests < 2) failures.push(`${name}: the second scan did not fetch the date model again`)
    if (!(scans[1].issue.status === 'verified' && scans[1].issue.date === SPECIMEN.issue)) failures.push(`${name}: the second scan did not read the date`)
  }
} finally {
  server.kill()
}
failures.forEach((failure) => process.stdout.write(`FAIL ${failure}\n`))
process.stdout.write(failures.length === 0 ? 'ENGHANG OK: a stalled model download does not block the next scan\n' : '')
if (failures.length > 0) process.exitCode = 1
