// Feeds degraded "phone photo" variants of the specimens to the page and prints how many read correctly, and whether
// the date of issue worked out from each read is the expected one (a read whose check digits pass must never show a
// wrong date).
import { spawn } from 'node:child_process'
import { webkit } from 'playwright'
import { degradedPhoto } from './degrade.mjs'
import { SPECIMENS, issueMatches, readIssueRow } from './specimens.mjs'

const PORT = Number(process.env.PORT || 8796)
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
let issueWrong = 0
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
      const read = verdict.startsWith('✓')
      const issue = await readIssueRow(page)
      const issueOk = !read || issueMatches(issue, specimen.issue)
      if (!issueOk) issueWrong += 1
      total += 1
      if (read) ok += 1
      process.stdout.write(`${read ? 'OK  ' : 'FAIL'} | ${specimen.name} | ${variant.name} | ${verdict.slice(0, 90)}\n`)
      if (read) process.stdout.write(`     issue ${issueOk ? 'as expected' : 'WRONG'} (${issue.date || '—'} ${issue.status})\n`)
    }
  }
  await browser.close()
} finally {
  server.kill()
}
process.stdout.write(`\nSCORE ${ok}/${total} read correctly\nISSUE wrong on ${issueWrong} of ${ok} reads\n`)
if (issueWrong > 0) process.exitCode = 1
