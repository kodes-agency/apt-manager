// Feeds degraded "phone photo" variants of the specimens to the page and prints how many read correctly, and how
// the printed date of issue came out (a wrong 'verified' date must never happen).
import { spawn } from 'node:child_process'
import { webkit } from 'playwright'
import { degradedPhoto } from './degrade.mjs'
import { issueTally, readIssueRow, timing, waitForIssueRow } from './issue-e2e.mjs'

const PORT = Number(process.env.PORT || 8796)
// Ground truth: the date of issue printed on the MRZ side of each specimen.
const SPECIMENS = [
  { path: 'test/specimens/Bulgarian_Identity_card_-_back__2024_.png', issue: '17.06.2024' },
  { path: 'test/specimens/Bulgarian_identity_card_back.png', issue: '01.08.2009' },
  { path: 'test/specimens/Bulgaria_passport_data_page_sample.jpg', issue: '20.03.2010' },
  { path: 'test/specimens/Mustermann_Deutscher_Personalausweis__2010__R_ckseite.jpg', issue: '01.11.2010' },
]
const DEFAULT_VARIANTS = [
  { name: 'card 60%, 3°, blur 1.2', scale: 0.6, angleDeg: 3, blurPx: 1.2 },
  { name: 'card 45%, -2°, blur 1.5', scale: 0.45, angleDeg: -2, blurPx: 1.5, offsetY: -0.1 },
  { name: 'card 80%, 6°, blur 0.8', scale: 0.8, angleDeg: 6, blurPx: 0.8, offsetY: 0.12 },
  { name: 'card 70%, 1°, dim 0.55', scale: 0.7, angleDeg: 1, blurPx: 1, brightness: 0.55 },
  { name: 'card 55%, -5°, off-centre, blur 2', scale: 0.55, angleDeg: -5, blurPx: 2, offsetX: 0.12, offsetY: 0.2 },
]
// VARIANTS_JSON lets an evaluator run held-out conditions without editing this file.
const VARIANTS = process.env.VARIANTS_JSON ? JSON.parse(process.env.VARIANTS_JSON) : DEFAULT_VARIANTS

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
let ok = 0
let total = 0
const issues = issueTally()
const issueMs = []
try {
  const browser = await webkit.launch()
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${PORT}/photo.html`)
  for (const specimen of SPECIMENS) {
    for (const variant of VARIANTS) {
      const buffer = await degradedPhoto(page, specimen.path, variant)
      await page.evaluate(() => { document.getElementById('status').textContent = '' })
      await page.setInputFiles('#library', { name: 'photo.jpg', mimeType: 'image/jpeg', buffer })
      await page.waitForFunction(() => /Done\.|Something went wrong/.test(document.getElementById('status').textContent), null, { timeout: 180000 })
      const verdict = (await page.locator('#result p.big').first().textContent().catch(() => '(none)')) || ''
      await waitForIssueRow(page)
      const issue = await readIssueRow(page)
      const outcome = issues.add(issue, specimen.issue)
      if (issue.ms !== null) issueMs.push(issue.ms)
      total += 1
      if (verdict.startsWith('✓')) ok += 1
      process.stdout.write(`${verdict.startsWith('✓') ? 'OK  ' : 'FAIL'} | ${specimen.path.split('/').pop().slice(0, 32)} | ${variant.name} | ${verdict.slice(0, 90)}\n`)
      process.stdout.write(`     issue ${outcome} (${issue.date || '—'} ${issue.status}, ${issue.ms} ms)\n`)
    }
  }
  await browser.close()
} finally {
  server.kill()
}
const { median, max } = timing(issueMs)
process.stdout.write(`\nSCORE ${ok}/${total} read correctly\n${issues.line()}\nISSUE extra time median ${median} ms, max ${max} ms\n`)
