// Runs the photo page in WebKit and Chromium against public-domain specimens, prints the verdicts and checks that the
// code lines read and that the date of issue worked out from their expiry date is the expected one (test/specimens.mjs).
import { spawn } from 'node:child_process'
import { webkit, chromium } from 'playwright'
import { SPECIMENS, issueMatches, readIssueRow } from './specimens.mjs'

const PORT = Number(process.env.PORT || 8799)

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
let mrzOk = 0
let issueOk = 0
let total = 0
try {
  for (const browserType of [webkit, chromium]) {
    const browser = await browserType.launch()
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${PORT}/photo.html`)
    for (const specimen of SPECIMENS) {
      await page.evaluate(() => { document.getElementById('status').textContent = '' })
      await page.setInputFiles('#library', specimen.path)
      await page.waitForFunction(() => /Done\.|Something went wrong/.test(document.getElementById('status').textContent), null, { timeout: 120000 })
      const verdict = await page.locator('#result p.big').first().textContent().catch(() => '(none)')
      const rows = await page.locator('#result table tr').allTextContents().catch(() => [])
      const issue = await readIssueRow(page)
      total += 1
      if (verdict.startsWith('✓')) mrzOk += 1
      const correct = issueMatches(issue, specimen.issue)
      if (correct) issueOk += 1
      process.stdout.write(`${browserType.name()} | ${specimen.name} | ${verdict}\n   ${rows.join(' | ')}\n`)
      process.stdout.write(`   ISSUE ${correct ? 'OK  ' : 'FAIL'} expected ${specimen.issue.date || '—'} ${specimen.issue.status}, got ${issue.date || '—'} ${issue.status} ("${issue.text}")\n`)
    }
    await browser.close()
  }
} finally {
  server.kill()
}
process.stdout.write(`\nMRZ ${mrzOk}/${total} read correctly\nISSUE ${issueOk}/${total} as expected\n`)
if (mrzOk !== total || issueOk !== total) process.exitCode = 1
