// Real app, temporary Postgres and in-process bucket. No guest or vendor data.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { chromium } from 'playwright'
import type { Browser, Page } from 'playwright'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, expect, inject, test } from 'vitest'
import {
  addBlock,
  createGuide,
  deleteBlock,
  publishGuide,
  unpublishGuide,
} from '#/modules/guides/index.server'
import { MAX_PHOTO_UPLOAD, PHOTO_ID_PATTERN } from '#/modules/media'
import { newId } from '#/shared/ids'
import type { CookieJar } from '../support/cookie-jar'
import {
  clearGuestData,
  db,
  putSetting,
  seedStay,
  seedStandardPoints,
  seedGrant,
  DOOR_CODE,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import { samplePhoto } from '../support/guide-photo'
import '../support/locator-matchers'
import { openConnection } from '../support/offline-connection'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import { captureErrors, hydrated, settled } from '../support/page-helpers'

const server = inject('server')
const screens = process.env.UI_SCREENS_DIR
const apartmentId = '019b0000-0000-7000-8000-000000000a10'
const slug = 'finding-the-entrance'
const caption = {
  en: 'Look for the green awning.',
  bg: 'Потърсете зелената тента.',
}
const dates = { arrivalIn: -1, departureIn: 2, checkedIn: true }
let jar: CookieJar
let day: Buffer
let evening: Buffer
let browser: Browser
let staying: SeededStay
let guideId: string

async function reset() {
  await clearGuestData()
  await db.execute(sql`delete from guide`)
  await db.execute(sql`delete from media where purpose='guide'`)
}

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.215')
  day = await samplePhoto()
  evening = await samplePhoto(false)
})

beforeEach(async () => {
  await reset()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  staying = await seedStay(dates)
  const guide = await createGuide(db, {
    title: { en: 'Finding the entrance', bg: 'Как да намерите входа' },
    category: 'entrance',
    apartmentId,
    visibility: 'after_check_in',
    sortOrder: 1,
  })
  if (!guide.ok) throw Error('Test guide failed')
  guideId = guide.value.id
})
afterAll(async () => {
  await browser.close()
  await reset()
  await db.$client.end()
})

const endpoint = () => server.url + '/api/guide-photos/' + guideId
const guest = (stay: SeededStay, id: string) =>
  server.url + '/s/' + stay.token + '/photos/' + slug + '/' + id
const upload = (
  data: Uint8Array,
  origin = server.origin,
  type = 'image/jpeg',
  cookie = jar.header(),
) =>
  fetch(endpoint(), {
    method: 'POST',
    headers: { 'content-type': type, origin, cookie },
    body: new Uint8Array(data),
  })

async function uploadDay() {
  const result = await upload(day)
  expect(result.status).toBe(201)
  expect(result.headers.get('cache-control')).toBe('no-store')
  const body = (await result.json()) as { id: string }
  expect(Object.keys(body)).toEqual(['id'])
  expect(body.id).toMatch(PHOTO_ID_PATTERN)
  return body.id
}
async function publishPhoto() {
  const mediaId = await uploadDay()
  const saved = await addBlock(db, guideId, {
    type: 'photo',
    content: { mediaId, caption },
  })
  if (!saved.ok) throw Error('Photo save refused')
  expect((await publishGuide(db, guideId, new Date())).ok).toBe(true)
  return { mediaId, blockId: saved.value.id }
}

test('photo upload checks the owner, origin, JPEG decoder and size before saving a private image', async () => {
  expect((await upload(day, server.origin, 'image/jpeg', '')).status).toBe(401)
  expect((await upload(day, 'https://other.invalid')).status).toBe(403)
  expect((await upload(day, server.origin, 'image/png')).status).toBe(415)
  expect((await upload(new Uint8Array([0xff, 0xd8, 0xff, 0xff]))).status).toBe(
    422,
  )
  const refused = await upload(new Uint8Array(MAX_PHOTO_UPLOAD + 1))
  expect(refused.status).toBe(413)
  // An immediate valid retry must work after a rejected request.
  const id = await uploadDay()
  const url = endpoint() + '?id=' + id
  expect((await fetch(url)).status).toBe(401)
  const headers = { cookie: jar.header() }
  expect((await fetch(url.replace(guideId, newId()), { headers })).status).toBe(
    404,
  )
  const image = await fetch(url, { headers })
  expect(image.status).toBe(200)
  expect(image.headers.get('cache-control')).toBe('no-store')
  expect(image.headers.get('content-type')).toBe('image/webp')
  const metadata = await sharp(
    new Uint8Array(await image.arrayBuffer()),
  ).metadata()
  expect(metadata.width).toBe(1600)
  expect(metadata.exif).toBeUndefined()
  const thumbnail = await fetch(url + '&size=thumbnail', { headers })
  expect(thumbnail.headers.get('cache-control')).toBe('no-store')
  const small = await sharp(
    new Uint8Array(await thumbnail.arrayBuffer()),
  ).metadata()
  expect(small.format).toBe('webp')
  expect(small.width).toBe(192)
  expect(small.height).toBe(192)
  expect(small.exif).toBeUndefined()
  expect((await fetch(guest(staying, id))).status).toBe(404)
})

test('an oversized chunked upload leaves no reusable connection with unread bytes', async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(MAX_PHOTO_UPLOAD))
      controller.enqueue(new Uint8Array(1))
      controller.close()
    },
  })
  const init = {
    method: 'POST',
    headers: {
      origin: server.origin,
      cookie: jar.header(),
      'content-type': 'image/jpeg',
    },
    body: stream,
    duplex: 'half' as const,
  }
  const rejected = await fetch(endpoint(), init)
  expect(rejected.status).toBe(413)
  expect(rejected.headers.get('connection')).toBe('close')
  expect((await upload(day)).status).toBe(201)
})

test('guide HTML and its images carry the same earlier guest link deadline', async () => {
  const { mediaId } = await publishPhoto()
  const last = Date.now() + 600_000
  await db.execute(
    sql`update guest_link set expires_at=${new Date(last).toISOString()} where stay_id=${staying.stayId}`,
  )
  for (const path of [
    guest(staying, mediaId),
    server.url + '/s/' + staying.token + '/guides/' + slug,
  ]) {
    const response = await fetch(path)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-guide-until')).toBe(String(last + 1))
  }
})

test('photo URLs enforce block membership, publication, apartment, link, stay and check-in on every read', async () => {
  const { blockId, mediaId } = await publishPhoto()
  const url = guest(staying, mediaId)
  const image = await fetch(url)
  expect(image.status).toBe(200)
  expect(image.headers.get('content-type')).toBe('image/webp')
  expect(Number(image.headers.get('x-guide-until'))).toBeGreaterThan(Date.now())
  expect(image.headers.get('cache-control')).toBe('private, no-cache')
  // An image fetch alone never signals a guest opening the check-in link.
  const link = await db.execute(
    sql`select first_opened_at, last_opened_at from guest_link where stay_id = ${staying.stayId}`,
  )
  expect(link.rows).toEqual([{ first_opened_at: null, last_opened_at: null }])
  expect((await fetch(guest(staying, await uploadDay()))).status).toBe(404)
  expect((await fetch(url.replace(slug, 'other'))).status).toBe(404)
  for (const over of [
    { apartmentId: '019b0000-0000-7000-8000-000000000a11' },
    { checkedIn: false },
    { held: true },
    { revoked: true },
    { status: 'cancelled' as const },
    { checkOutAt: new Date(Date.now() - 1000) },
  ]) {
    const stay = await seedStay({ ...dates, ...over })
    expect((await fetch(guest(stay, mediaId))).status).toBe(404)
  }
  await unpublishGuide(db, guideId)
  expect((await fetch(url)).status).toBe(404)
  await addBlock(db, guideId, { type: 'text', content: { body: caption } })
  await publishGuide(db, guideId, new Date())
  expect((await deleteBlock(db, guideId, blockId)).ok).toBe(true)
  expect((await fetch(url)).status).toBe(404)
})

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
async function inspect(page: Page, name: string) {
  await settled(page)
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0)
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  if (screens) {
    await mkdir(screens, { recursive: true })
    await page.screenshot({
      path: join(screens, name + '.png'),
      fullPage: !name.includes('zoom'),
    })
  }
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([])
}

async function setupPage(width: number, asOwner: boolean) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    hasTouch: width < 600,
  })
  if (asOwner) await addSessionCookies(context, server, jar)
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__cspViolations?.push(e.violatedDirective),
    )
  })
  const errors = captureErrors(page)
  return { context, page, errors }
}
const file = (bytes: Buffer) => ({
  name: 'private-name.jpg',
  mimeType: 'image/jpeg',
  buffer: bytes,
})
const editorPath = () => server.url + '/admin/guides/' + guideId

async function addStandalone(page: Page) {
  await button(page, 'Add photo').click()
  const form = page.getByRole('form', { name: 'New block' })
  const input = form.locator('input[type=file]')
  await input.setInputFiles(file(day))
  const thumb = form.getByRole('img', { name: 'Selected photo' })
  await expect(thumb).toBeVisible()
  await expect
    .poll(() => thumb.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBe(1600)
  const original = await thumb.getAttribute('src')
  await input.setInputFiles(file(Buffer.from('<svg></svg>')))
  await expect(form.getByText(/previous photo is still selected/)).toBeVisible()
  expect(await thumb.getAttribute('src')).toBe(original)
  await button(page, 'Remove photo').click()
  await button(page, 'Undo removal').click()
  expect(await thumb.getAttribute('src')).toBe(original)
  await form.getByLabel('Caption (English)').fill(caption.en)
  await form.getByLabel('Caption (Bulgarian)').fill(caption.bg)
  await inspect(page, 'photo-form-390')
  await form.getByRole('button', { name: 'Preview' }).click()
  const preview = page.getByRole('region', { name: 'Preview' })
  await expect(preview.getByText(caption.en)).toBeVisible()
  await button(page, 'Български').click()
  await expect(preview.getByText(caption.bg)).toBeVisible()
  await inspect(page, 'photo-preview-bg-390')
  await button(page, 'Back to editing').click()
  expect(await form.getByLabel('Caption (English)').inputValue()).toBe(
    caption.en,
  )
  await button(page, 'Add block').click()
  await form.waitFor({ state: 'hidden' })
}

async function addDirections(page: Page) {
  await button(page, 'Add steps').click()
  const form = page.getByRole('form', { name: 'New block' })
  await form
    .getByLabel('Step 1 (English)')
    .fill('At night, look for the lights.')
  await form
    .getByLabel('Step 1 (Bulgarian)')
    .fill('Вечер следвайте светлините.')
  // Hold the upload so a change made during the request must survive its completion.
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/guide-photos/*', async (route) => {
    if (route.request().method() === 'POST') await pending
    await route.continue()
  })
  const uploaded = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url() === endpoint(),
  )
  await form.locator('input[type=file]').setInputFiles(file(evening))
  const req = await uploaded
  expect(req.headers()['content-type']).toBe('image/jpeg')
  const sent = req.postDataBuffer()
  expect(sent?.includes('private-name.jpg')).toBe(false)
  const info = await sharp(sent ?? Buffer.alloc(0)).metadata()
  expect(info.width).toBe(2048)
  expect(info.exif).toBeUndefined()
  expect(await button(page, 'Add block').isDisabled()).toBe(true)
  await form
    .getByLabel('Step 1 (English)')
    .fill('At night, look for the lit windows.')
  release()
  await expect(
    form.getByRole('img', { name: 'Selected photo for step 1' }),
  ).toBeVisible()
  await button(page, 'Add step').click()
  await form.getByLabel('Step 2 (English)').fill('Follow the stone path.')
  await button(page, 'Move step 2 up').click()
  await expect(
    form.getByRole('img', { name: 'Selected photo for step 2' }),
  ).toBeVisible()
  expect(await form.getByLabel('Step 2 (English)').inputValue()).toBe(
    'At night, look for the lit windows.',
  )
  await button(page, 'Remove step 2').click()
  await button(page, 'Undo step removal').click()
  await inspect(page, 'photo-steps-390')
  await button(page, 'Add block').click()
  await form.waitFor({ state: 'hidden' })
}

test('phone editor keeps unfinished photos private, previews translations, reorders paired steps and publishes', async () => {
  const { context, page, errors } = await setupPage(390, true)
  try {
    await page.goto(editorPath())
    await hydrated(page)
    await addStandalone(page)
    await addDirections(page)
    expect(
      (await fetch(server.url + '/s/' + staying.token + '/guides/' + slug))
        .status,
    ).toBe(404)
    await button(page, 'Publish').click()
    await expect(button(page, 'Unpublish')).toBeVisible()
    await page.reload()
    await hydrated(page)
    await page.setViewportSize({ width: 320, height: 800 })
    expect(
      await page
        .locator('.guides-tabs .ui-icon')
        .first()
        .evaluate((icon) => icon.getBoundingClientRect().width),
    ).toBeLessThan(30)
    await inspect(page, 'photo-editor-320')
    await page.setViewportSize({ width: 1440, height: 940 })
    await inspect(page, 'photo-editor-1440')
    await page.goto(server.url + '/admin/guides')
    await hydrated(page)
    await page.getByLabel('Find a guide').fill('входа')
    await expect(page.getByText('2 photos', { exact: true })).toBeVisible()
    await inspect(page, 'photo-library-1440')
    await page.getByLabel('Status', { exact: true }).selectOption('draft')
    await expect(page.getByText('No matching guides')).toBeVisible()
    await button(page, 'Clear filters').click()
    await expect(
      page.getByRole('link', { name: 'Finding the entrance' }),
    ).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
  await viewGallery()
})

async function viewGallery() {
  const { page, context, errors } = await setupPage(390, false)
  try {
    const response = await page.goto(
      server.url + '/s/' + staying.token + '/guides/' + slug + '?lang=bg',
    )
    expect(response?.headers()['x-guide-photos']?.split(',')).toHaveLength(2)
    await hydrated(page)
    await expect(page.getByText(caption.bg)).toBeVisible()
    await expect(page.getByText('Вечер следвайте светлините.')).toBeVisible()
    await expect(page.getByText('Follow the stone path.')).toHaveAttribute(
      'lang',
      'en',
    )
    await expect
      .poll(() =>
        page
          .locator('figure img')
          .evaluateAll(
            (nodes) =>
              nodes.filter((n) => (n as HTMLImageElement).naturalWidth > 0)
                .length,
          ),
      )
      .toBe(2)
    await inspect(page, 'photo-guest-bg-390')
    const opener = button(page, 'Увеличете снимка 1 от 2')
    await opener.click()
    await button(page, 'Следваща снимка').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Вечер следвайте светлините.')).toBeVisible()
    const big = dialog.locator('img')
    await expect
      .poll(() => big.evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBe(1600)
    await big.evaluate((img) => (img as HTMLImageElement).decode())
    expect((await big.boundingBox())?.width).toBeGreaterThan(300)
    await inspect(page, 'photo-zoom-390')
    await dialog
      .getByRole('button', { name: 'Увеличете', exact: true })
      .last()
      .click()
    await expect(page.locator('.guide-gallery__canvas')).toHaveAttribute(
      'data-zoomed',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
}

async function cachedPictures(page: Page) {
  return page.evaluate(async () => {
    const keys = await (await caches.open('pages')).keys()
    return keys.filter((item) => item.url.includes('/photos/')).length
  })
}

test('the first checked-in home visit saves the pictures. They still decode and enlarge with the server disconnected', async () => {
  const { mediaId } = await publishPhoto()
  const { door } = await seedStandardPoints()
  await seedGrant({
    stayId: staying.stayId,
    accessPointId: door,
    pin: DOOR_CODE,
  })
  const connection = await openConnection(server)
  const { context, page } = await setupPage(390, false)
  try {
    const path = connection.url + '/s/' + staying.token
    await page.goto(path)
    await hydrated(page)
    await expect.poll(() => cachedPictures(page), { timeout: 10000 }).toBe(1)
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => (await (await caches.open('stays')).keys()).length,
          ),
        { timeout: 10000 },
      )
      .toBe(1)
    connection.cut()
    const response = await page.goto(path + '/guides/' + slug)
    expect(response?.fromServiceWorker()).toBe(true)
    await hydrated(page)
    await expect(page.getByText(caption.en)).toBeVisible()
    await expect
      .poll(() =>
        page
          .locator('figure img')
          .evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBe(1600)
    await button(page, 'Enlarge photo 1 of 1').click()
    const big = page.getByRole('dialog').locator('img')
    await big.evaluate((img) => (img as HTMLImageElement).decode())
    await button(page, 'Close photo').click()
    // Simulate the deadline being passed while the device is disconnected.
    const key = path + '/guides/' + slug
    await page.evaluate(async (guideKey) => {
      const cache = await caches.open('pages')
      const entry = await cache.match(guideKey, { ignoreVary: true })
      if (!entry) throw Error('Missing guide')
      const headers = new Headers(entry.headers)
      headers.set('x-guide-until', '1')
      await cache.put(guideKey, new Response(entry.body, { headers }))
    }, key)
    const gone = await page.evaluate(
      async (url) =>
        fetch(url)
          .then((reply) => !reply.ok)
          .catch(() => true),
      path + '/photos/' + slug + '/' + mediaId,
    )
    expect(gone).toBe(true)
    await expect.poll(() => cachedPictures(page)).toBe(0)
    await expect(page.goto(key)).rejects.toThrow()
  } finally {
    connection.cut()
    await context.close()
  }
})

test('removing a guide also drops its offline images when the phone reconnects', async () => {
  await publishPhoto()
  const { context, page } = await setupPage(390, false)
  try {
    const url = server.url + '/s/' + staying.token + '/guides/' + slug
    await page.goto(url)
    await expect(page.getByText(/saved on your phone/i)).toBeVisible()
    await expect.poll(() => cachedPictures(page)).toBe(1)
    await unpublishGuide(db, guideId)
    const reply = await page.reload()
    expect(reply?.status()).toBe(404)
    await expect.poll(() => cachedPictures(page)).toBe(0)
  } finally {
    await context.close()
  }
})

test('a pending save freezes the submitted text. A concurrent deletion releases the editor', async () => {
  const id = await uploadDay()
  const added = await addBlock(db, guideId, {
    type: 'photo',
    content: { mediaId: id, caption },
  })
  if (!added.ok) throw Error(added.error.kind)
  const { context, page } = await setupPage(390, true)
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  try {
    await page.goto(editorPath())
    await hydrated(page)
    const edit = page.getByRole('button', { name: /Edit block 1/ })
    await edit.click()
    const form = page.getByRole('form', { name: 'Edit block' })
    const field = form.getByLabel('Caption (English)')
    await field.fill('A new landmark')
    await page.route('**/*', async (route) => {
      if (route.request().method() === 'POST') await pending
      await route.continue()
    })
    await button(page, 'Save block').click()
    await expect.poll(() => field.isDisabled()).toBe(true)
    release()
    await form.waitFor({ state: 'hidden' })
    await edit.click()
    expect(await field.inputValue()).toBe('A new landmark')
    expect((await deleteBlock(db, guideId, added.value.id)).ok).toBe(true)
    await page.getByLabel('Title (English)').fill('Another entrance')
    await button(page, 'Save details').click()
    await form.waitFor({ state: 'hidden' })
    await button(page, 'Add steps').click()
    await expect(page.getByLabel('Step 1 (English)')).toBeVisible()
  } finally {
    release()
    await context.close()
  }
})
