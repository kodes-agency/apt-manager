// Runs the live scanner in WebKit and Chromium with a fake camera: the page's getUserMedia returns a canvas stream
// showing a public-domain specimen where the guide frame is, back first and then, once the page asks to turn the card
// over, the front. Checks the whole guided flow: auto-capture of each side, the Cyrillic names read from the front
// (Bulgarian cards and passport), and the date of issue. Then the camera lifecycle: closing during start-up or mid-scan
// and a video that will not play must never leave the camera on.
// Front specimens (Wikimedia Commons, public domain): "New Bulgarian ID card (front).png";
// "Bulgarian identity card.png" (Bulgarian Government, 2010 model); "Mustermann Deutscher Personalausweis (2010)
// Vorderseite.jpg" (Bundesministerium des Innern). Back specimens: see docs/research/mrz-esti.md.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { webkit, chromium } from 'playwright'

const PORT = Number(process.env.PORT || 8798)
const STEP_TIMEOUT_MS = 90000
const VIEWPORT = Object.freeze({ width: 390, height: 844 })
// Share of the fake camera's width the document fills: about the guide frame (86% of a 390 px wide screen showing a
// 1080 px wide portrait video at 844/1920 scale is 762 px of 1080).
const FILL = 0.7

const S = 'test/specimens/'
const CASES = [
  {
    name: 'BG ID 2024', doc: 'id', back: `${S}Bulgarian_Identity_card_-_back__2024_.png`, front: `${S}New_Bulgarian_ID_card__front_.png`,
    cyrillic: { Фамилия: 'ИВАНОВА', Име: 'СЛАВИНА', Презиме: 'ГЕОРГИЕВА' }, issue: '17.06.2024',
  },
  {
    name: 'BG ID 2010', doc: 'id', back: `${S}Bulgarian_identity_card_back.png`, front: `${S}Bulgarian_identity_card_front.png`,
    cyrillic: { Фамилия: 'ИВАНОВА', Име: 'МАРИЦА', Презиме: 'РАДНЕВА' }, issue: '01.08.2009',
  },
  {
    name: 'BG passport', doc: 'passport', back: `${S}Bulgaria_passport_data_page_sample.jpg`, front: null,
    cyrillic: { Фамилия: 'ИВАНОВА', Име: 'МАРИЦА', Презиме: 'РАДНЕВА' }, issue: '20.03.2010',
  },
  {
    name: 'DE ID 2010', doc: 'id', back: `${S}Mustermann_Deutscher_Personalausweis__2010__R_ckseite.jpg`,
    front: `${S}Mustermann_Deutscher_Personalausweis__2010__Vorderseite.jpg`, cyrillic: null, issue: '01.11.2010',
  },
]

/**
 * Replaces getUserMedia with a portrait 1080x1920 canvas stream; window.__fakeCamera.show(url) changes the picture.
 * `delayMs` holds the camera grant back (a permission prompt); `failPlay` makes video.play() reject once. Every track
 * handed out is kept in window.__fakeTracks, so a test can check that none is left running.
 */
function fakeCamera({ fill, delayMs = 0, failPlay = false }) {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1920
  const ctx = canvas.getContext('2d')
  let picture = null
  const draw = () => {
    ctx.fillStyle = '#5d554c'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    if (picture) {
      const width = canvas.width * fill
      const height = (width * picture.naturalHeight) / picture.naturalWidth
      ctx.drawImage(picture, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
    }
  }
  setInterval(draw, 50)
  window.__fakeCamera = {
    show: async (url) => {
      const image = new Image()
      image.src = url
      await image.decode()
      picture = image
      draw()
    },
  }
  window.__fakeTracks = []
  const getUserMedia = async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    const stream = canvas.captureStream(20)
    window.__fakeTracks.push(...stream.getTracks())
    return stream
  }
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  if (failPlay) {
    const play = HTMLMediaElement.prototype.play
    let failed = false
    HTMLMediaElement.prototype.play = function playOnceFailing() {
      if (failed) return play.call(this)
      failed = true
      return Promise.reject(new DOMException('play() was blocked', 'NotAllowedError'))
    }
  }
}

const liveTracks = (page) => page.evaluate(() => window.__fakeTracks.filter((track) => track.readyState === 'live').length)
const onIntro = (page) => page.evaluate(() => !document.getElementById('intro').hidden && document.getElementById('scanner').hidden)

/** Camera lifecycle: the camera is never left on, and the guest can always back out. */
const LIFECYCLE = [
  {
    name: 'close while the camera starts',
    camera: { delayMs: 1500 },
    run: async (page) => {
      await page.click('.choice[data-doc="id"]')
      await page.waitForTimeout(300)
      await page.click('#close')
      await page.waitForTimeout(2500)
      return { intro: await onIntro(page), live: await liveTracks(page) }
    },
    expect: { intro: true, live: 0 },
  },
  {
    name: 'video will not play after the camera was granted',
    camera: { failPlay: true },
    run: async (page) => {
      await page.click('.choice[data-doc="id"]')
      await page.waitForSelector('#camera-problem:not([hidden])', { timeout: 10000 })
      const problem = await page.$eval('#camera-problem', (p) => p.textContent)
      return { intro: await onIntro(page), live: await liveTracks(page), blamesGuest: /blocked/i.test(problem) }
    },
    expect: { intro: true, live: 0, blamesGuest: false },
  },
  {
    name: 'close in the middle of a scan',
    camera: {},
    run: async (page) => {
      await page.evaluate((url) => window.__fakeCamera.show(url), dataUrl(CASES[0].back))
      await page.click('.choice[data-doc="id"]')
      await page.waitForFunction(() => /Front/.test(document.getElementById('step-label').textContent), null, { timeout: STEP_TIMEOUT_MS })
      await page.click('#close')
      await page.waitForTimeout(500)
      return { intro: await onIntro(page), live: await liveTracks(page) }
    },
    expect: { intro: true, live: 0 },
  },
  {
    name: 'passport guide has the passport page shape',
    camera: {},
    run: async (page) => {
      await page.click('.choice[data-doc="passport"]')
      await page.waitForSelector('#scanner:not([hidden])')
      const box = await page.$eval('#guide', (guide) => guide.getBoundingClientRect().toJSON())
      return { pageShaped: Math.abs(box.width / box.height - 1.42) < 0.02 }
    },
    expect: { pageShaped: true },
  },
]

const dataUrl = (file) => `data:${file.endsWith('.png') ? 'image/png' : 'image/jpeg'};base64,${fs.readFileSync(file).toString('base64')}`

async function runCase(page, testCase) {
  const started = Date.now()
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await page.evaluate((url) => window.__fakeCamera.show(url), dataUrl(testCase.back))
  await page.click(`.choice[data-doc="${testCase.doc}"]`)
  if (testCase.front) {
    await page.waitForFunction(() => /Front/.test(document.getElementById('step-label').textContent) && document.getElementById('flip').hidden, null, { timeout: STEP_TIMEOUT_MS })
    const backMs = Date.now() - started
    await page.evaluate((url) => window.__fakeCamera.show(url), dataUrl(testCase.front))
    process.stdout.write(`   back captured after ${backMs} ms\n`)
  }
  await page.waitForSelector('#review:not([hidden])', { timeout: STEP_TIMEOUT_MS })
  await page.waitForFunction(() => {
    const cell = document.getElementById('issue-date')
    return !cell || cell.dataset.status !== 'pending'
  }, null, { timeout: STEP_TIMEOUT_MS })
  const rows = await page.$$eval('#review-body tr', (trs) => trs.map((tr) => [...tr.children].map((cell) => cell.textContent)))
  const issue = await page.$eval('#issue-date', (cell) => ({ status: cell.dataset.status, source: cell.dataset.source, text: cell.textContent })).catch(() => null)
  const verdict = await page.$eval('#review-body .verdict', (p) => p.textContent)
  return { rows, issue, verdict, ms: Date.now() - started }
}

function check(testCase, outcome) {
  const failures = []
  if (!outcome.verdict.startsWith('✓')) failures.push(`verdict: ${outcome.verdict}`)
  for (const [label, expected] of Object.entries(testCase.cyrillic || {})) {
    const cell = outcome.rows.find(([th]) => th === label)
    if (!cell || cell[1] !== `${expected} ✓ read from the document`) failures.push(`${label}: ${cell ? cell[1] : 'missing'}`)
  }
  if (!outcome.issue || outcome.issue.status !== 'verified' || !outcome.issue.text.startsWith(testCase.issue)) {
    failures.push(`issue: ${outcome.issue ? `${outcome.issue.text} (${outcome.issue.status})` : 'no row'}`)
  }
  return failures
}

const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT), HTTPS_PORT: '0' }, stdio: 'ignore' })
await new Promise((resolve) => setTimeout(resolve, 600))
let passed = 0
let total = 0
try {
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch()
    for (const testCase of CASES) {
      const context = await browser.newContext({ viewport: VIEWPORT })
      await context.addInitScript(fakeCamera, { fill: FILL })
      const page = await context.newPage()
      total += 1
      process.stdout.write(`${browserType.name()} | ${testCase.name}\n`)
      try {
        const outcome = await runCase(page, testCase)
        const failures = check(testCase, outcome)
        if (failures.length === 0) passed += 1
        process.stdout.write(`   ${failures.length === 0 ? 'OK  ' : 'FAIL'} in ${outcome.ms} ms ${failures.join(' | ')}\n`)
        if (failures.length > 0) process.stdout.write(`   rows: ${outcome.rows.map((cells) => cells.join(': ')).join(' | ')}\n`)
      } catch (error) {
        const hint = await page.$eval('#hint', (p) => p.textContent).catch(() => '?')
        const step = await page.$eval('#step-label', (p) => p.textContent).catch(() => '?')
        process.stdout.write(`   FAIL ${error.message.split('\n')[0]} (step "${step}", hint "${hint}")\n`)
      }
      await context.close()
    }
    for (const scenario of LIFECYCLE) {
      const context = await browser.newContext({ viewport: VIEWPORT })
      await context.addInitScript(fakeCamera, { fill: FILL, ...scenario.camera })
      const page = await context.newPage()
      await page.goto(`http://127.0.0.1:${PORT}/`)
      total += 1
      try {
        const outcome = await scenario.run(page)
        const ok = JSON.stringify(outcome) === JSON.stringify(scenario.expect)
        if (ok) passed += 1
        process.stdout.write(`${browserType.name()} | ${scenario.name}\n   ${ok ? 'OK  ' : 'FAIL'} ${JSON.stringify(outcome)}\n`)
      } catch (error) {
        process.stdout.write(`${browserType.name()} | ${scenario.name}\n   FAIL ${error.message.split('\n')[0]}\n`)
      }
      await context.close()
    }
    await browser.close()
  }
} finally {
  server.kill()
}
process.stdout.write(`\nLIVE ${passed}/${total} guided scans and camera lifecycle checks correct\n`)
if (passed !== total) process.exitCode = 1
