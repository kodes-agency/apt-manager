import { MAX_PHOTO_UPLOAD, PHOTO_ID_PATTERN } from '#/modules/media'

const ownerEndpoint = (guideId: string) =>
  '/api/guide-photos/' + encodeURIComponent(guideId)
export const ownerPhotoUrl = (
  guideId: string,
  id: string,
  size?: 'thumbnail',
) =>
  ownerEndpoint(guideId) +
  '?id=' +
  encodeURIComponent(id) +
  (size ? '&size=thumbnail' : '')
const MAX_FILE = 24 * 1024 * 1024
const MAX_EDGE = 2048
const unsupported =
  'This photo couldn’t be read. Try a JPEG, PNG or WebP, or use Safari for an iPhone photo.'

// Only raster formats. Never put an arbitrary file or a user-supplied URL in the DOM.
async function imageType(file: File) {
  const header = new Uint8Array(await file.slice(0, 32).arrayBuffer())
  const text = String.fromCharCode(...header)
  if (header[0] === 255 && header[1] === 216 && header[2] === 255)
    return 'image/jpeg'
  if (header[0] === 137 && text.slice(1, 4) === 'PNG') return 'image/png'
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP')
    return 'image/webp'
  if (text.slice(4, 8) === 'ftyp') {
    if (/^avif|^avis/.test(text.slice(8))) return 'image/avif'
    if (/^(?:heic|heix|heim|heis|mif1|msf1)/.test(text.slice(8)))
      return 'image/heic'
  }
  return null
}

async function decode(file: File, type: string) {
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error())
    reader.onerror = () => reject(new Error())
    reader.readAsDataURL(file.slice(0, file.size, type))
  })
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

// Drawing applies the phone's orientation and discards metadata before sending.
// The server separately checks and re-encodes the upload.
async function prepare(file: File, signal: AbortSignal) {
  const type = await imageType(file)
  if (!type || signal.aborted) return null
  const picture = await decode(file, type)
  const { naturalWidth: w, naturalHeight: h } = picture
  signal.throwIfAborted()
  if (!w || !h || w * h > 55_000_000) return null
  const ratio = Math.min(1, MAX_EDGE / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * ratio))
  canvas.height = Math.max(1, Math.round(h * ratio))
  try {
    const context = canvas.getContext('2d')
    if (!context) return null
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(picture, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9),
    )
  } finally {
    canvas.width = 1
    canvas.height = 1
    picture.removeAttribute('src')
  }
}

// Some WebKit versions add a fresh EXIF block on canvas export. Strip the
// application metadata from the encoder's JPEG header as well. Keep the
// frame and scan data intact. Only ever used on our own canvas output.
async function withoutMetadata(encoded: Blob): Promise<Blob | null> {
  const bytes = new Uint8Array(await encoded.arrayBuffer())
  if (bytes[0] !== 255 || bytes[1] !== 216) return null
  let offset = 2
  let kept = 0
  const parts: Blob[] = []
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 255) return null
    const marker = bytes[offset + 1]
    if (marker === 0xda) {
      return new Blob([...parts, encoded.slice(kept)], { type: 'image/jpeg' })
    }
    const length = (bytes[offset + 2] << 8) + bytes[offset + 3]
    if (length < 2) return null
    const end = offset + 2 + length
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      parts.push(encoded.slice(kept, offset))
      kept = end
    }
    offset = end
  }
  return null
}

type Outcome = { id: string } | { error: string }

export async function uploadPhoto(
  guideId: string,
  file: File,
  signal: AbortSignal,
  ready: () => void,
): Promise<Outcome> {
  if (file.size > MAX_FILE)
    return { error: 'Choose a photo smaller than 24 MB.' }
  const jpeg = await prepare(file, signal).catch(() => null)
  if (!jpeg || !jpeg.size || jpeg.type !== 'image/jpeg' || signal.aborted)
    return { error: unsupported }
  if (jpeg.size > MAX_PHOTO_UPLOAD) return { error: 'Try a smaller photo.' }
  const cleaned = await withoutMetadata(jpeg).catch(() => null)
  if (!cleaned) return { error: unsupported }
  try {
    signal.throwIfAborted()
    ready()
    const response = await fetch(ownerEndpoint(guideId), {
      method: 'POST',
      headers: { 'content-type': 'image/jpeg' },
      body: cleaned,
      redirect: 'error',
      signal,
    })
    if (response.status === 401 || response.status === 403)
      return { error: 'Sign in again before adding a photo.' }
    if (response.status === 413) return { error: 'Try a smaller photo.' }
    if (response.status === 422 || response.status === 415)
      return { error: unsupported }
    if (response.status === 429)
      return { error: 'Please wait a moment and try again.' }
    if (response.status === 201) {
      const data: unknown = await response.json()
      if (
        data &&
        typeof data === 'object' &&
        'id' in data &&
        typeof data.id === 'string' &&
        PHOTO_ID_PATTERN.test(data.id)
      )
        return { id: data.id }
    }
  } catch {
    // Display a fixed message. Provider errors and filenames stay out of the editor.
  }
  return {
    error: 'Couldn’t upload the photo. Check your connection and try again.',
  }
}
