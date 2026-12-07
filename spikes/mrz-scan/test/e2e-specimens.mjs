// Runs the test page in WebKit and Chromium against public-domain specimens, prints the verdicts and checks that
// the MRZ reads and that the printed date of issue is found and verified against the MRZ expiry date.
import { spawn } from 'node:child_process'
import { webkit, chromium } from 'playwright'
import { hasIssueWording, readIssueRow, timing, waitForIssueRow } from './issue-e2e.mjs'

const PORT = Number(process.env.PORT || 8799)
// Ground truth: the date of issue printed on the MRZ side of each specimen.
const SPECIMENS = [
  { path: 'test/specimens/Bulgarian_Identity_card_-_back__2024_.png', issue: '17.06.2024' },
  { path: 'test/specimens/Bulgarian_identity_card_back.png', issue: '01.08.2009' },
  { path: 'test/specimens/Bulgaria_passport_data_page_sample.jpg', issue: '20.03.2010' },
  { path: 'test/specimens/Mustermann_Deutscher_Personalausweis__2010__R_ckseite.jpg', issue: '01.11.2010' },
]

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
let mrzOk = 0
let issueOk = 0
let total = 0
const issueMs = []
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
      await waitForIssueRow(page)
      const rows = await page.locator('#result table tr').allTextContents().catch(() => [])
      const issue = await readIssueRow(page)
      total += 1
      if (verdict.startsWith('✓')) mrzOk += 1
      const correct = issue.status === 'verified' && issue.date === specimen.issue && hasIssueWording(issue)
      if (correct) issueOk += 1
      if (issue.ms !== null) issueMs.push(issue.ms)
      process.stdout.write(`${browserType.name()} | ${specimen.path.split('/').pop()} | ${verdict}\n   ${rows.join(' | ')}\n`)
      process.stdout.write(`   ISSUE ${correct ? 'OK  ' : 'FAIL'} expected ${specimen.issue} verified, got ${issue.date || '—'} ${issue.status} in ${issue.ms} ms${hasIssueWording(issue) ? '' : ` (wrong wording: "${issue.text}")`}\n`)
    }
    await browser.close()
  }
} finally {
  server.kill()
}
const { median, max } = timing(issueMs)
process.stdout.write(`\nMRZ ${mrzOk}/${total} read correctly\nISSUE ${issueOk}/${total} verified and correct (extra time median ${median} ms, max ${max} ms)\n`)
if (mrzOk !== total || issueOk !== total) process.exitCode = 1
