import { afterEach, expect, test, vi } from 'vitest'
import { MAX_PHOTO_UPLOAD } from '#/modules/media'
import { ownerPhotoUrl, uploadPhoto } from './photo-upload'

const id = crypto.randomUUID()
const scan = Uint8Array.of(255, 218, 0, 2, 1, 2, 3, 255, 217)
const frame = Uint8Array.of(255, 192, 0, 4, 0, 1)
const safe = Uint8Array.of(255, 216, ...frame, ...scan)
const canvasJpeg = new Blob(
  [
    Uint8Array.of(
      255,
      216,
      255,
      225,
      0,
      6,
      69,
      120,
      105,
      102,
      ...frame,
      255,
      254,
      0,
      3,
      5,
      ...scan,
    ),
  ],
  { type: 'image/jpeg' },
)
const fixture = (content: BlobPart) =>
  new File([content], 'personal.jpg', { type: 'image/jpeg' })
const jpeg = fixture(Uint8Array.of(255, 216, 255, 1))
const ready = vi.fn()
const send = vi.fn<typeof fetch>()
const choose = (file = jpeg, signal = new AbortController().signal) =>
  uploadPhoto('guide', file, signal, ready)
afterEach(() => {
  vi.unstubAllGlobals()
  send.mockReset()
  ready.mockClear()
})

// Simulate the browser APIs at the image boundary. E2E covers the real decoder.
function browser({
  width = 1440,
  height = 2880,
  encoded = canvasJpeg,
  fail = false,
}: {
  width?: number
  height?: number
  encoded?: Blob | null
  fail?: boolean
} = {}) {
  const drawImage = vi.fn()
  const capture = vi.fn()
  class Reader {
    result = ''
    onload = vi.fn()
    onerror = vi.fn()
    readAsDataURL(blob: Blob) {
      capture(blob.type)
      this.result = 'data:' + blob.type + ';base64,AAAA'
      if (fail) this.onerror()
      else this.onload()
    }
  }
  class Picture {
    naturalWidth = width
    naturalHeight = height
    decode = async () => {}
    removeAttribute = vi.fn()
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillRect: vi.fn(), drawImage }),
    toBlob: (done: (image: Blob | null) => void) => done(encoded),
  }
  vi.stubGlobal('FileReader', Reader)
  vi.stubGlobal('Image', Picture)
  vi.stubGlobal('document', { createElement: () => canvas })
  vi.stubGlobal('fetch', send)
  return { drawImage, canvas, capture }
}

test('resamples a portrait, releases the canvas and posts only the encoded bytes to the owner endpoint', async () => {
  const { drawImage, canvas } = browser()
  send.mockResolvedValue(Response.json({ id }, { status: 201 }))
  expect(await choose()).toEqual({ id })
  expect(ready).toHaveBeenCalledOnce()
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1024, 2048)
  expect([canvas.width, canvas.height]).toEqual([1, 1])
  const [path, options] = send.mock.calls[0]
  expect(path).toBe('/api/guide-photos/guide')
  expect(options).toMatchObject({
    method: 'POST',
    headers: { 'content-type': 'image/jpeg' },
    redirect: 'error',
  })
  expect(new Uint8Array(await (options?.body as Blob).arrayBuffer())).toEqual(
    safe,
  )
  expect(ownerPhotoUrl('a/b', 'x&y')).toBe('/api/guide-photos/a%2Fb?id=x%26y')
})

test.each([
  [fixture(Uint8Array.of(137, 80, 78, 71)), 'image/png'],
  [fixture('RIFF0000WEBP'), 'image/webp'],
  [fixture('0000ftypheic'), 'image/heic'],
  [fixture('0000ftypmif1'), 'image/heic'],
  [fixture('0000ftypavif'), 'image/avif'],
] as const)(
  'uses the file signature, even when the name and MIME type disagree (%s)',
  async (file, type) => {
    const { capture, drawImage } = browser({ width: 200, height: 100 })
    send.mockResolvedValue(Response.json({ id }, { status: 201 }))
    expect(await choose(file)).toEqual({ id })
    expect(capture).toHaveBeenCalledWith(type)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 200, 100)
  },
)

test('never sends active files, cancelled reads, excessive decoded pixels, or a failed or oversized canvas result', async () => {
  const { capture } = browser()
  for (const unsafe of ['<svg/>', '0000ftypisom', 'RIFF0000AVI ', 'GIF89a']) {
    expect(await choose(fixture(unsafe))).toHaveProperty('error')
  }
  expect(await choose(jpeg, AbortSignal.abort())).toHaveProperty('error')
  expect(capture).not.toHaveBeenCalled()
  for (const options of [
    { fail: true },
    { width: 0 },
    { width: 8000, height: 8000 },
    { encoded: null },
    { encoded: new Blob() },
    { encoded: new Blob(['not a jpeg']) },
    {
      encoded: new Blob([new Uint8Array(MAX_PHOTO_UPLOAD + 1)], {
        type: 'image/jpeg',
      }),
    },
  ]) {
    browser(options)
    expect(await choose()).toHaveProperty('error')
  }
  const huge = fixture('input')
  Object.defineProperty(huge, 'size', { value: 25 * 1024 * 1024 })
  expect(await choose(huge)).toMatchObject({
    error: expect.stringMatching(/24 MB/),
  })
  expect(send).not.toHaveBeenCalled()
  expect(ready).not.toHaveBeenCalled()
})

test.each([
  [401, /Sign in/],
  [403, /Sign in/],
  [413, /smaller/],
  [415, /read/],
  [422, /read/],
  [429, /wait/],
  [503, /try again/],
] as const)(
  'a %i gives an actionable message without exposing the response',
  async (status, pattern) => {
    browser()
    send.mockResolvedValue(new Response('private failure', { status }))
    const result = await choose()
    expect(result).toMatchObject({ error: expect.stringMatching(pattern) })
    expect(JSON.stringify(result)).not.toContain('private')
  },
)

test('network failures and malformed upload acknowledgements never supply an image source', async () => {
  browser()
  send.mockRejectedValueOnce(Error('private'))
  expect(await choose()).toMatchObject({
    error: expect.stringMatching(/connection/),
  })
  for (const value of [
    null,
    {},
    { id: 3 },
    { id: 'https://other.invalid' },
    { id: '../secret' },
  ]) {
    send.mockResolvedValueOnce(Response.json(value, { status: 201 }))
    expect(await choose()).toHaveProperty('error')
  }
})

test('rejects malformed or truncated segments from a failed encoder without uploading', async () => {
  for (const data of [
    [9],
    [255, 216, 1, 1, 0, 2],
    [255, 216, 255, 225, 0, 1],
    [255, 216, 255, 225, 255, 255],
    [255, 216, 255, 217],
  ]) {
    browser({
      encoded: new Blob([Uint8Array.from(data)], { type: 'image/jpeg' }),
    })
    expect(await choose()).toHaveProperty('error')
  }
  expect(send).not.toHaveBeenCalled()
})
