import { expect, test } from 'vitest'
import sharp from 'sharp'
import { newId } from '#/shared/ids'
import { MAX_PHOTO_UPLOAD, MAX_PHOTO_BYTES, photoKey } from '#/modules/media'
import { fakeGuidePhotos } from '#/integrations/fakes/guide-photos'
import { createGuidePhotos } from '#/integrations/bucket'

const config = {
  endpoint: 'https://t3.storageapi.dev',
  region: 'auto',
  bucket: 'guide-test',
  accessKeyId: 'sample-id',
  secretAccessKey: 'fake-test-key',
}
function setup(region = config.region) {
  const requests: Request[] = []
  const objects = new Map<string, Uint8Array<ArrayBuffer>>()
  const store = createGuidePhotos(
    { ...config, region },
    async (input, init) => {
      const r = new Request(input, init)
      requests.push(r)
      const path = new URL(r.url).pathname
      if (r.method === 'PUT') {
        objects.set(path, new Uint8Array(await r.arrayBuffer()))
        return new Response(null, { status: 200 })
      }
      if (r.method === 'DELETE') {
        objects.delete(path)
        return new Response(null, { status: 204 })
      }
      const value = objects.get(path)
      return value
        ? new Response(value, { headers: { 'content-type': 'image/webp' } })
        : new Response(null, { status: 404 })
    },
  )
  return { store, requests }
}
const key = photoKey(newId(), crypto.randomUUID())!

test('photo preparation respects EXIF orientation, removes metadata and limits dimensions and file size', async () => {
  const { store, requests } = setup()
  const bytes = await sharp({
    create: { width: 2000, height: 1000, channels: 3, background: 'green' },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer()
  const photo = await store.prepare(bytes)
  if (!photo.ok) throw Error(photo.error)
  const details = await sharp(photo.value.bytes).metadata()
  expect(details.format).toBe('webp')
  expect(details.width).toBe(800)
  expect(details.height).toBe(1600)
  expect(details.orientation).toBeUndefined()
  expect(details.exif).toBeUndefined()
  expect(details.xmp).toBeUndefined()
  expect(details.icc).toBeUndefined()
  expect(photo.value.bytes.byteLength).toBeLessThanOrEqual(MAX_PHOTO_BYTES)
  expect(requests).toHaveLength(0)
})
test('unreadable, active, oversized and excessive-pixel input cannot reach storage', async () => {
  const { store, requests } = setup()
  const huge = await sharp({
    create: { width: 3100, height: 2900, channels: 3, background: 'green' },
  })
    .jpeg()
    .toBuffer()
  for (const bytes of [
    new TextEncoder().encode('<svg>not a photo</svg>'),
    Uint8Array.of(255, 216, 255, 1, 1, 1),
    huge,
    new Uint8Array(MAX_PHOTO_UPLOAD + 1),
  ])
    expect((await store.prepare(bytes)).ok).toBe(false)
  expect(requests).toHaveLength(0)
})

test.each(['auto', 'ams'])(
  'the real signed transport (%s) and the in-memory store agree on the private photo lifecycle',
  async (region) => {
    const { store, requests } = setup(region)
    const bytes = await sharp({
      create: { width: 90, height: 95, channels: 3, background: 'green' },
    })
      .webp()
      .toBuffer()
    const image = { width: 90, height: 95, bytes: new Uint8Array(bytes) }
    for (const storage of [store, fakeGuidePhotos(image)]) {
      for (const path of [
        '../id',
        'https://other.invalid/image.webp',
        key + '/../x',
        key + '?secret',
      ]) {
        expect(await storage.get(path)).toEqual({ ok: false, error: 'invalid' })
        expect((await storage.put(path, bytes)).ok).toBe(false)
        expect((await storage.remove(path)).ok).toBe(false)
      }
      expect(await storage.get(key)).toEqual({ ok: false, error: 'missing' })
      expect((await storage.thumbnail(image.bytes)).ok).toBe(true)
      expect((await storage.thumbnail(new Uint8Array())).ok).toBe(false)
      expect((await storage.put(key, image.bytes)).ok).toBe(true)
      expect(await storage.get(key)).toEqual({ ok: true, value: image.bytes })
      expect((await storage.remove(key)).ok).toBe(true)
      expect((await storage.remove(key)).ok).toBe(true)
      expect((await storage.get(key)).ok).toBe(false)
    }
    expect(requests.map((r) => r.method)).toEqual([
      'GET',
      'PUT',
      'GET',
      'DELETE',
      'DELETE',
      'GET',
    ])
    for (const r of requests) {
      expect(r.redirect).toBe('error')
      expect(r.url).toBe('https://guide-test.t3.storageapi.dev/' + key)
      expect(r.headers.get('authorization')).toContain('/auto/s3/aws4_request')
      expect(r.headers.get('authorization')).not.toContain(
        config.secretAccessKey,
      )
    }
  },
)

test('a provider outage or unexpected content never returns unsafe bytes or credentials', async () => {
  for (const handler of [
    async () => {
      throw Error('do not log')
    },
    async () => new Response('broken', { status: 503 }),
    async () =>
      new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    async () =>
      new Response(new Uint8Array(MAX_PHOTO_BYTES + 1), {
        headers: { 'content-type': 'image/webp' },
      }),
    async () =>
      new Response('<html>', { headers: { 'content-type': 'image/webp' } }),
  ]) {
    const store = createGuidePhotos(config, handler)
    expect(await store.get(key)).toEqual({ ok: false, error: 'unavailable' })
  }
})

test('an untrusted host, region or bucket can never receive a signed request', async () => {
  let sends = 0
  for (const bad of [
    { endpoint: 'https://t3.storageapi.dev.attacker.example' },
    { region: 'unknown' },
    { bucket: 'malformed/name' },
  ]) {
    const store = createGuidePhotos({ ...config, ...bad }, async () => {
      sends++
      return new Response()
    })
    expect(await store.get(key)).toEqual({ ok: false, error: 'unavailable' })
  }
  expect(sends).toBe(0)
})
