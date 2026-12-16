import type { Result } from '#/shared/result'
import { isRowId } from '#/shared/ids'

// The owner's phone prepares a JPEG. Only a smaller, metadata-free WebP is stored.
export const MAX_PHOTO_UPLOAD = 4 * 1024 * 1024
export const MAX_PHOTO_BYTES = 1024 * 1024
export const MAX_GUIDE_PHOTOS = 24
export const PHOTO_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export interface GuidePhoto {
  readonly bytes: Uint8Array
  readonly width: number
  readonly height: number
}
export type PhotoFailure =
  'invalid' | 'unavailable' | 'missing' | 'too_large' | 'busy'
export type PhotoResult<T> = Result<T, PhotoFailure>
export interface GuidePhotos {
  readonly thumbnail: (webp: Uint8Array) => Promise<PhotoResult<Uint8Array>>
  readonly prepare: (jpeg: Uint8Array) => Promise<PhotoResult<GuidePhoto>>
  readonly put: (key: string, bytes: Uint8Array) => Promise<PhotoResult<void>>
  readonly get: (key: string) => Promise<PhotoResult<Uint8Array>>
  readonly remove: (key: string) => Promise<PhotoResult<void>>
}

// The immutable prefix binds an upload to its guide, even before a block references it.
// Never put original filenames or captions in the bucket.
export function photoKey(guideId: string, id: string) {
  return isRowId(guideId) && PHOTO_ID_PATTERN.test(id)
    ? `guides/${guideId}/${id}.webp`
    : null
}
export function isPhotoKey(key: string) {
  const parts = key.split('/')
  return parts.length === 3 && photoKey(parts[1], parts[2].slice(0, -5)) === key
}
