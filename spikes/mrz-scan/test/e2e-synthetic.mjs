// Feeds browser-rendered synthetic documents (date formats the specimens lack: month names in several languages,
// bilingual months, two-digit years, slashes) as phone photos to the page, in WebKit and Chromium, and checks the
// MRZ and the date of issue. Prints "SYNTHETIC ..." and the ISSUE tally (documents with a "Date of issue" row only);
// exits non-zero on a miss. Also checks that the row is left out when the citizenship does not need it, and the
// foreign personal number row.
import { spawn } from 'node:child_process'
import { webkit, chromium } from 'playwright'
import { degradedFromDataUrl } from './degrade.mjs'
import { issueTally, readIssueRow, timing, waitForIssueRow } from './issue-e2e.mjs'
import { ISSUE_DOCS, renderIssueDoc } from './synthetic-issue-docs.mjs'

const PORT = Number(process.env.PORT || 8797)
const PHOTO = { scale: 0.62, angleDeg: -2, blurPx: 1, offsetY: 0.03 }

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
let mrzOk = 0
let issueOk = 0
let total = 0
const issues = issueTally()
const issueMs = []
try {
  for (const browserType of [webkit, chromium]) {
    const browser = await browserType.launch()
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${PORT}/photo.html`)
    for (const doc of ISSUE_DOCS) {
      const buffer = await degradedFromDataUrl(page, await renderIssueDoc(page, doc), PHOTO)
      await page.evaluate(() => { document.getElementById('status').textContent = '' })
      await page.setInputFiles('#library', { name: 'photo.jpg', mimeType: 'image/jpeg', buffer })
      await page.waitForFunction(() => /Done\.|Something went wrong/.test(document.getElementById('status').textContent), null, { timeout: 120000 })
      const verdict = (await page.locator('#result p.big').first().textContent().catch(() => '(none)')) || ''
      await waitForIssueRow(page)
      const issue = await readIssueRow(page)
      const rows = await page.locator('#result table tr').allTextContents()
      const personalOk = !doc.expected.personalNumber || rows.some((text) => text.startsWith('Personal number') && text.endsWith(doc.expected.personalNumber))
      const wantsRow = doc.expected.row !== false
      const outcome = wantsRow ? issues.add(issue, doc.expected.date) : issue.status === 'missing' ? 'no row (not required)' : 'ROW SHOWN'
      if (issue.ms !== null) issueMs.push(issue.ms)
      const wrongVerified = issue.status === 'verified' && issue.date !== doc.expected.date
      const issueCorrect = !wantsRow ? issue.status === 'missing'
        : doc.expected.verified ? issue.status === 'verified' && issue.date === doc.expected.date : !wrongVerified
      const correct = issueCorrect && personalOk
      total += 1
      if (verdict.startsWith('✓')) mrzOk += 1
      if (correct) issueOk += 1
      process.stdout.write(`${correct ? 'OK  ' : 'FAIL'} | ${browserType.name()} | ${doc.name} | MRZ ${verdict.slice(0, 30)} | issue ${outcome} (${issue.date || '—'} ${issue.status}, ${issue.ms} ms)${personalOk ? '' : ' | personal number row missing'}\n`)
    }
    await browser.close()
  }
} finally {
  server.kill()
}
const { median, max } = timing(issueMs)
process.stdout.write(`\nSYNTHETIC mrz=${mrzOk}/${total} issueAsExpected=${issueOk}/${total}\n${issues.line()}\nISSUE extra time median ${median} ms, max ${max} ms\n`)
if (mrzOk !== total || issueOk !== total) process.exitCode = 1
