// The live document scanner on the check-in page, in Chromium against the production build, with Chromium's fake
// camera (--use-fake-device-for-media-stream and --use-file-for-fake-video-capture). The camera shows a public-domain
// specimen: the back of the 2024 Bulgarian ID card (Ministry of Interior, Wikimedia Commons; docs/research/mrz-esti.md
// section 3), never a real document. The scan must fill the card (Cyrillic names, ЕГН, date of issue worked out from
// the expiry date), and the guest confirms it. Also: the camera-blocked path (decision 93), no CSP violation while
// the OCR runs, nothing of the document leaving the phone over the network, every camera track ended once the
// scanner closes, and the OCR files' headers. Set UI_SCREENS_DIR to save screenshots (specimen data only).
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { issueLink } from '#/modules/guest-links'
import { insertLink } from '#/modules/guest-links/index.server'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { insertStay } from '../support/insert-stay'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import { captureErrors, hydrated } from '../support/page-helpers'

const server = inject('server')
const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: inject('dataKeyV1') }),
)
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const SPECIMEN = 'test/fixtures/specimens/bg-id-2024-back.jpg'
const TODAY = sofiaDateOf(new Date())
const ARRIVAL = addDays(TODAY, 1)
const DEPARTURE = addDays(TODAY, 3)
// OCR in a headless browser on a busy machine: the first scan also loads the reader.
const SCAN_MS = 120_000
const SHOW_MS = 10_000
/** No request body during a scan comes near an image's size: the draft save is a few hundred bytes. */
const MAX_BODY_BYTES = 16_384
/**
 * What must never leave the phone: image data, the raw code lines (the ID card's first line starts IDBGR, filler is
 * `<<`), the expiry date, and the Latin names a Bulgarian's card is filled in Cyrillic instead of.
 */
const NEVER_SENT = /data:image|IDBGR|<<|340617|2034-06-17|IVANOVA|SLAVINA/

/**
 * Two fake cameras: a portrait phone camera for the 320 px page, a landscape one for the 1440 px page. `fill` is the
 * share of the camera's width the card takes, so it sits inside the guide frame of that layout.
 */
const CAMERAS = {
  portrait: { width: 1080, height: 1920, fill: 0.7 },
  landscape: { width: 1920, height: 1080, fill: 0.27 },
} as const
type CameraName = keyof typeof CAMERAS

declare global {
  interface Window {
    __cspViolations?: Array<string>
    __cameraTracks?: Array<MediaStreamTrack>
  }
}

let workDir: string
const browsers = new Map<CameraName | 'blocked', Browser>()
let bookingId = BOOKING_ID_START.guestScanner

/** RGBA pixels to one YUV 4:2:0 frame (BT.601, full range). */
function toI420(rgba: Uint8Array, width: number, height: number): Buffer {
  const y = Buffer.alloc(width * height)
  const u = Buffer.alloc((width / 2) * (height / 2))
  const v = Buffer.alloc((width / 2) * (height / 2))
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const i = (row * width + col) * 4
      const [r, g, b] = [rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0]
      y[row * width + col] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
      if (row % 2 === 0 && col % 2 === 0) {
        const c = (row / 2) * (width / 2) + col / 2
        u[c] = Math.round(128 - 0.168736 * r - 0.331264 * g + 0.5 * b)
        v[c] = Math.round(128 + 0.5 * r - 0.418688 * g - 0.081312 * b)
      }
    }
  }
  return Buffer.concat([y, u, v])
}

/** A one-frame .y4m of the specimen lying on a table, centred, drawn by a browser canvas. */
async function fakeVideo(
  helper: Browser,
  name: CameraName,
  specimen: string,
): Promise<string> {
  const camera = CAMERAS[name]
  const page = await helper.newPage()
  const base64 = await page.evaluate(
    async ({ src, frame }) => {
      const { width, height, fill } = frame
      const image = new Image()
      image.src = src
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (ctx === null) throw new Error('no canvas')
      ctx.fillStyle = '#5d554c'
      ctx.fillRect(0, 0, width, height)
      const w = width * fill
      const h = (w * image.naturalHeight) / image.naturalWidth
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
      const bytes = ctx.getImageData(0, 0, width, height).data
      let text = ''
      for (let i = 0; i < bytes.length; i += 0x8000)
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return btoa(text)
    },
    { src: specimen, frame: camera },
  )
  await page.close()
  const frame = toI420(
    Buffer.from(base64, 'base64'),
    camera.width,
    camera.height,
  )
  const header = `YUV4MPEG2 W${camera.width} H${camera.height} F10:1 Ip A1:1 C420jpeg\n`
  const path = join(workDir, `${name}.y4m`)
  await writeFile(
    path,
    Buffer.concat([Buffer.from(header), Buffer.from('FRAME\n'), frame]),
  )
  return path
}

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'scanner-e2e-'))
  const specimen = `data:image/jpeg;base64,${(await readFile(SPECIMEN)).toString('base64')}`
  const helper = await chromium.launch()
  for (const name of Object.keys(CAMERAS) as CameraName[]) {
    const video = await fakeVideo(helper, name, specimen)
    browsers.set(
      name,
      await chromium.launch({
        args: [
          '--use-fake-device-for-media-stream',
          '--use-fake-ui-for-media-stream',
          `--use-file-for-fake-video-capture=${video}`,
        ],
      }),
    )
  }
  await helper.close()
  // For the pages without a camera: each test says how the camera is blocked.
  browsers.set('blocked', await chromium.launch())
  await db.execute(sql`
    insert into setting (key, value) values ('checkin.scan_enabled', 'true'::jsonb)
    on conflict (key) do update set value = excluded.value`)
}, 120_000)

afterAll(async () => {
  await Promise.all([...browsers.values()].map((browser) => browser.close()))
  await rm(workDir, { recursive: true, force: true })
  await db.$client.end()
})

/** A booked stay with a live guest link; returns the link token. */
async function stayWithLink(): Promise<string> {
  bookingId += 1
  const { id: stayId } = await insertStay(db, {
    beds24BookingId: bookingId,
    arrivalOn: ARRIVAL,
    departureOn: DEPARTURE,
    numAdult: 1,
    numChild: 0,
  })
  const issued = issueLink({
    stayId,
    departureOn: DEPARTURE,
    checkOutAt: null,
    graceDays: 1,
    origin: 'https://stay.example.test',
  })
  if (!issued.ok) throw new Error(issued.error)
  const inserted = await insertLink(
    db,
    cipher,
    issued.value.record,
    issued.value.secret,
  )
  if (!inserted.ok) throw new Error(inserted.error)
  return issued.value.secret.token
}

interface SentRequest {
  readonly url: string
  readonly body: Buffer | null
}

interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
  /** Every request of the page and its workers. */
  readonly requests: Array<SentRequest>
}

async function visit(
  browser: Browser,
  path: string,
  viewport: { width: number; height: number },
  permissions: string[] = [],
  cameraRefused = false,
): Promise<Visit> {
  const context = await browser.newContext({ viewport })
  // As a browser does when the guest, or an in-app browser, says no to the camera.
  if (cameraRefused)
    await context.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    })
  if (permissions.length > 0)
    await context.grantPermissions(permissions, { origin: server.url })
  const requests: Array<SentRequest> = []
  context.on('request', (request) => {
    requests.push({ url: request.url(), body: request.postDataBuffer() })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(SHOW_MS)
  // Keeps every camera track the page opens, to check each one is stopped (not only detached from the video).
  await page.addInitScript(() => {
    window.__cameraTracks = []
    const media = navigator.mediaDevices as MediaDevices | undefined
    if (media === undefined) return
    const original = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints) => {
      const stream = await original(constraints)
      window.__cameraTracks?.push(...stream.getTracks())
      return stream
    }
  })
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  const errors = captureErrors(page)
  // The OCR worker runs under its own CSP (the /ocr/ files' headers): its violations show on the worker's console.
  page.on('worker', (worker) => {
    worker.on('console', (message) => {
      if (message.type() === 'error') errors.push(`worker: ${message.text()}`)
    })
  })
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(200)
  await hydrated(page)
  return { page, context, errors, requests }
}

async function shot(page: Page, name: string, focus?: Locator): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await focus?.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(SCREENS_DIR, `${name}.png`) })
}

async function shows(locator: Locator, timeout = SHOW_MS): Promise<void> {
  await expect.poll(() => locator.first().isVisible(), { timeout }).toBe(true)
}
const labelled = (page: Page, name: string) =>
  page.getByLabel(new RegExp(`^${name}`))

/** Past the "Before you start" screen to the card, whether or not the page's scripts were ready for the click. */
async function start(page: Page, name = 'Start'): Promise<void> {
  await expect
    .poll(
      async () => {
        const button = page.getByRole('button', { name, exact: true })
        if ((await button.count()) > 0) await button.click()
        return page.locator('select[name="citizenship"]').count()
      },
      { timeout: 15_000 },
    )
    .toBe(1)
}

/** A line of the list a scan fills in ("Date of issue ... 17.06.2024"). */
async function reads(page: Page, term: string, value: string): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator('.check-in-review .ui-facts__item')
        .filter({ hasText: term })
        .first()
        .textContent(),
    )
    .toContain(value)
}

async function expectAxeClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    results.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
}

async function expectClean({ page, errors }: Visit): Promise<void> {
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  expect(errors).toEqual([])
  const sideways = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(sideways).toBeLessThanOrEqual(0)
}

/** No camera track may be left running once the scanner closed: each one has ended, not only left the video. */
async function cameraIsOff(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const video = document.querySelector('video')
    const detached = video === null || video.srcObject === null
    const tracks = window.__cameraTracks ?? []
    return detached && tracks.every((track) => track.readyState === 'ended')
  })
}

const cameraTracksOpened = (page: Page): Promise<number> =>
  page.evaluate(() => window.__cameraTracks?.length ?? 0)

/** Every request went to this origin (the OCR worker's included), and no body carried the document. */
function expectNothingLeftThePhone({ requests }: Visit): void {
  const origin = new URL(server.url).origin
  expect(requests.length).toBeGreaterThan(0)
  expect(
    requests
      .filter((request) => new URL(request.url).origin !== origin)
      .map((request) => request.url),
  ).toEqual([])
  for (const { url, body } of requests) {
    expect(decodeURIComponent(url)).not.toMatch(NEVER_SENT)
    if (body === null) continue
    expect(body.length).toBeLessThan(MAX_BODY_BYTES)
    expect(body.toString('utf8')).not.toMatch(NEVER_SENT)
  }
}

describe('scanning a Bulgarian ID card', () => {
  test.each([
    { width: 320, height: 640, camera: 'portrait' },
    { width: 1440, height: 900, camera: 'landscape' },
  ] as const)(
    'at $width px the scan fills the card and the guest confirms it',
    async ({ width, height, camera }) => {
      const browser = browsers.get(camera)
      if (!browser) throw new Error('no browser')
      const token = await stayWithLink()
      const opened = await visit(browser, `/s/${token}/check-in?lang=en`, {
        width,
        height,
      })
      const { page } = opened
      const tag = `scanner-${width}`
      await start(page)
      await shows(page.getByRole('heading', { name: 'Scan your document' }))
      await shot(
        page,
        `${tag}-1-panel`,
        page.getByRole('heading', { name: 'Scan your document' }),
      )
      for (const choice of await page.locator('.scan-choice__text').all()) {
        const box = await choice.boundingBox()
        expect(box?.width).toBeGreaterThan(100)
      }
      await expectAxeClean(page)

      await page.getByRole('button', { name: /^ID card/ }).click()
      const cameraScreen = page.getByRole('dialog', { name: 'Document camera' })
      await shows(cameraScreen)
      await shows(cameraScreen.getByText('Back of the ID card'))
      await shows(cameraScreen.getByText('3 rows with <<<'))
      await shows(cameraScreen.locator('.scan-camera__zone'))
      await shows(
        page.locator('.scan-camera__guide[data-state="ready"]'),
        SCAN_MS,
      )
      await shot(page, `${tag}-2-camera`)
      expect(await page.getByText('Filled in from your document').count()).toBe(
        0,
      )
      expect(
        await page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .some((entry) => entry.name.includes('/ocr/')),
        ),
      ).toBe(false)
      if (camera === 'portrait') {
        // A completely dark native still must prompt a retake even while
        // the preview shows a readable card. The next tap uses the snapshot.
        await page.evaluate(() => {
          Object.defineProperty(window, 'ImageCapture', {
            configurable: true,
            value: class {
              takePhoto() {
                const canvas = document.createElement('canvas')
                canvas.width = 1440
                canvas.height = 2560
                canvas.getContext('2d')?.fillRect(0, 0, 1440, 2560)
                return new Promise((resolve) =>
                  canvas.toBlob(resolve, 'image/jpeg'),
                )
              }
            },
          })
        })
      }
      await cameraScreen.getByRole('button', { name: 'Take photo' }).click()
      if (camera === 'portrait') {
        await shows(cameraScreen.getByText(/Too dark/), SCAN_MS)
        await shot(page, 'scanner-retake')
        expect(await cameraIsOff(page)).toBe(false)
        await page.evaluate(() =>
          Object.defineProperty(window, 'ImageCapture', { value: undefined }),
        )
        await cameraScreen.getByRole('button', { name: 'Retake photo' }).click()
      }

      await shows(page.getByText('Filled in from your document'), SCAN_MS)
      expect(await cameraTracksOpened(page)).toBeGreaterThan(0)
      expect(await cameraIsOff(page)).toBe(true)
      await shows(page.getByText(/turned into Cyrillic/))
      await shows(page.getByText(/worked out from the expiry date/))
      // The guest reads what was scanned as a list, not as nine boxes.
      await reads(page, 'Citizenship', 'Bulgaria')
      await reads(page, 'Name', 'СЛАВИНА ГЕОРГИЕВА ИВАНОВА')
      await reads(page, 'Date of birth', '01.08.1995')
      await reads(page, 'Sex as in the document', 'Female')
      await reads(page, 'ЕГН', '9508010133')
      await reads(page, 'Document type', 'ID card')
      await reads(page, 'Document number', 'AA0000000')
      await reads(page, 'Issuing country', 'Bulgaria')
      await reads(page, 'Date of issue', '17.06.2024')
      await shot(
        page,
        `${tag}-3-filled`,
        page.getByText('Filled in from your document'),
      )
      await expectAxeClean(page)

      // The guest checks the fields and confirms.
      await page.getByRole('button', { name: 'Save guest' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
      await expectClean(opened)

      // Nothing of the scan is kept in the page's storage.
      const stored = await page.evaluate(() =>
        JSON.stringify({ ...localStorage, ...sessionStorage }),
      )
      expect(stored).not.toMatch(/IVANOVA|AA0000000|9508010133|340617/)
      // Nor does it leave over the network: only the card's fields went, to this origin.
      expectNothingLeftThePhone(opened)
      await opened.context.close()
    },
    SCAN_MS + 60_000,
  )
})

test('passport guide keeps instructions and shutter outside the page on small screens', async () => {
  const browser = browsers.get('portrait')
  if (!browser) throw new Error('no browser')
  const token = await stayWithLink()
  const opened = await visit(browser, `/s/${token}/check-in?lang=bg`, {
    width: 320,
    height: 568,
  })
  const { page } = opened
  await start(page, 'Започнете')
  await page.getByRole('button', { name: /^Паспорт/ }).click()
  const dialog = page.getByRole('dialog')
  await shows(dialog.getByText('2 реда с <<<'))
  await shows(dialog.getByRole('button', { name: 'Снимайте' }))
  // The fake camera shows a three-row card in the two-row passport frame.
  // Keep the shutter available without giving a green ready signal.
  await shows(dialog.getByText('Подравнете двата реда под снимката в паспорта'))
  expect(
    await dialog.locator('.scan-camera__guide').getAttribute('data-state'),
  ).toBe('searching')
  for (const [width, height] of [
    [320, 568],
    [568, 320],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height })
    await shot(page, `scanner-passport-${width}`)
    const guide = await dialog.locator('.scan-camera__guide').boundingBox()
    if (!guide) throw new Error('Missing passport guide')
    for (const name of ['step', 'hint', 'rows', 'shutter', 'icon-button']) {
      const box = await dialog
        .locator('.scan-camera__' + name)
        .first()
        .boundingBox()
      if (!box) throw new Error('Missing ' + name)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y + box.height).toBeLessThanOrEqual(height)
      expect(
        box.x + box.width <= guide.x ||
          box.x >= guide.x + guide.width ||
          box.y + box.height <= guide.y ||
          box.y >= guide.y + guide.height,
        name,
      ).toBe(true)
    }
  }
  await expectAxeClean(page)
  await dialog.getByRole('button', { name: 'Затворете камерата' }).click()
  await expect.poll(() => cameraIsOff(page)).toBe(true)
  await expectClean(opened)
  await opened.context.close()
})

describe('after a scan, a citizenship that does not ask the ЕГН or the father name', () => {
  // The scan filled fields the new group does not ask. They are hidden, so they must not be sent either, or
  // the server would refuse them and the guest could not save. (One specimen only, so the second document of a
  // rescan is simulated by changing the citizenship; the rescan itself is unit-tested in scan-fill.test.ts.)
  test(
    'leaves the hidden values out, so Save guest goes through',
    async () => {
      const browser = browsers.get('portrait')
      if (!browser) throw new Error('no browser')
      const token = await stayWithLink()
      const opened = await visit(browser, `/s/${token}/check-in?lang=en`, {
        width: 320,
        height: 640,
      })
      const { page } = opened
      await start(page)
      await page.getByRole('button', { name: /^ID card/ }).click()
      await page.getByRole('button', { name: 'Take photo' }).click()
      await shows(page.getByText('Filled in from your document'), SCAN_MS)
      await reads(page, 'ЕГН', '9508010133')

      await page.getByRole('button', { name: 'Edit: About you' }).click()
      await labelled(page, 'Citizenship').selectOption('GB')
      await expect.poll(() => labelled(page, 'ЕГН').count()).toBe(0)
      await expect.poll(() => labelled(page, "Father's name").count()).toBe(0)
      await labelled(page, 'First name').fill('Test')
      await labelled(page, 'Last name').fill('Guest')
      // Back to the list, which no longer has the ЕГН, and on to saving.
      await page
        .locator('form')
        .getByRole('button', { name: 'Continue', exact: true })
        .click()
      await expect
        .poll(() => page.locator('.check-in-review').first().textContent())
        .not.toContain('9508010133')
      await page.getByRole('button', { name: 'Save guest' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
      // Neither the draft saves nor the confirmation sent the hidden ЕГН or father name.
      const sent = opened.requests
        .filter((request) => request.body !== null)
        .map((request) => request.body?.toString('utf8') ?? '')
        .filter((body) => body.includes('Guest'))
      expect(sent.length).toBeGreaterThan(0)
      for (const body of sent) expect(body).not.toMatch(/9508010133|ГЕОРГИЕВА/)
      await expectClean(opened)
      await opened.context.close()
    },
    SCAN_MS + 60_000,
  )
})

describe('when the camera cannot be used', () => {
  test('a blocked camera sends the guest to the browser with a copy of the link, and the typed form stays', async () => {
    const browser = browsers.get('blocked')
    if (!browser) throw new Error('no browser')
    const token = await stayWithLink()
    const opened = await visit(
      browser,
      `/s/${token}/check-in?lang=en`,
      { width: 320, height: 640 },
      ['clipboard-read', 'clipboard-write'],
      true,
    )
    const { page } = opened
    await start(page)
    await page.getByRole('button', { name: /^Passport/ }).click()
    await shows(
      page.getByText('Open this page in your browser to scan'),
      SCAN_MS,
    )
    expect(await cameraIsOff(page)).toBe(true)
    await page.getByRole('button', { name: 'Copy the link' }).click()
    await shows(page.getByText('Link copied. Paste it into your browser.'))
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      page.url(),
    )
    await shot(
      page,
      'scanner-320-blocked',
      page.getByText('Open this page in your browser to scan'),
    )
    await expectAxeClean(page)
    // The typed form is right there.
    await labelled(page, 'Citizenship').selectOption('DE')
    await shows(page.getByLabel('First name'))
    expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
    await opened.context.close()
  }, 60_000)

  test('a browser without camera access for pages (an in-app browser) gets the same hint', async () => {
    const browser = browsers.get('blocked')
    if (!browser) throw new Error('no browser')
    const token = await stayWithLink()
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        value: undefined,
        configurable: true,
      })
    })
    const page = await context.newPage()
    await page.goto(`${server.url}/s/${token}/check-in?lang=bg`)
    await start(page, 'Започнете')
    await page
      .getByRole('button', { name: /^Лична карта/ })
      .click({ timeout: SHOW_MS })
    await shows(
      page.getByText('Отворете тази страница в браузъра си, за да сканирате'),
      SCAN_MS,
    )
    await shot(page, 'scanner-1440-in-app-bg')
    await context.close()
  }, 60_000)
})

describe('the OCR files', () => {
  test('are served from this origin, gzip, cached for good, under the OCR worker policy', async () => {
    const response = await fetch(
      `${server.url}/ocr/tesseract-7.0.0/core/tesseract-core-simd-lstm.wasm.js`,
      { headers: { 'accept-encoding': 'gzip' } },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-encoding')).toBe('gzip')
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(response.headers.get('content-security-policy')).toContain(
      "connect-src 'self'",
    )
    const model = await fetch(
      `${server.url}/ocr/mrz-1e7adfe/mrz.traineddata.gz`,
    )
    expect(model.status).toBe(200)
    await response.arrayBuffer()
    await model.arrayBuffer()
  })

  test('the licences page lists the scanner and font notices and is linked from the check-in page', async () => {
    const token = await stayWithLink()
    const browser = browsers.get('blocked')
    if (!browser) throw new Error('no browser')
    const opened = await visit(browser, `/s/${token}/check-in?lang=en`, {
      width: 320,
      height: 640,
    })
    const { page } = opened
    await start(page)
    await page.getByRole('link', { name: 'Open-source notices' }).click()
    await shows(
      page.getByRole('heading', { level: 1, name: 'Open-source notices' }),
    )
    for (const name of [
      'tesseract.js',
      'tesseractMRZ',
      'mrz',
      'Leptonica',
      'libpng',
      'zlib',
      'regenerator-runtime',
      'Cormorant Garamond',
      'React',
      'React DOM',
      'TanStack Router',
      'TanStack Start',
      'Zod',
    ])
      await shows(
        page.getByRole('heading', { level: 3, name: new RegExp(`^${name}`) }),
      )
    // Every licence text the page links to is served.
    const hrefs = await page
      .getByRole('link', { name: 'Full licence text' })
      .evaluateAll((links) =>
        links.map((link) => link.getAttribute('href') ?? ''),
      )
    expect(hrefs.length).toBeGreaterThanOrEqual(29)
    for (const href of hrefs) {
      const response = await fetch(`${server.url}${href}`)
      expect([href, response.status]).toEqual([href, 200])
      expect(await response.text()).toMatch(/licen[cs]e|copyright|permission/i)
    }
    await shot(page, 'licences-320')
    await expectAxeClean(page)
    await expectClean(opened)
    await opened.context.close()
  }, 60_000)
})
