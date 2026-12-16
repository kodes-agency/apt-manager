import sharp from 'sharp'
import { MAX_PHOTO_BYTES, MAX_PHOTO_UPLOAD } from '#/modules/media'
import type { GuidePhoto, PhotoResult } from '#/modules/media'
import { ok, err } from '#/shared/result'

// An input has already been resampled by the browser. Restrict decoded
// memory as well as file size. Never trust a MIME type or retain EXIF.
const MAX_PIXELS = 6_000_000
let active = 0
export async function prepare(
  jpeg: Uint8Array,
): Promise<PhotoResult<GuidePhoto>> {
  if (jpeg.byteLength > MAX_PHOTO_UPLOAD) return err('too_large')
  if (jpeg[0] !== 255 || jpeg[1] !== 216 || jpeg[2] !== 255)
    return err('invalid')
  if (active >= 2) return err('busy')
  active++
  try {
    for (const [size, quality] of [
      [1600, 82],
      [1280, 72],
    ]) {
      const { data, info } = await sharp(jpeg, {
        limitInputPixels: MAX_PIXELS,
        failOn: 'warning',
      })
        .rotate()
        .resize({
          width: size,
          height: size,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality })
        .toBuffer({ resolveWithObject: true })
      if (data.byteLength <= MAX_PHOTO_BYTES)
        return ok({
          bytes: new Uint8Array(data),
          width: info.width,
          height: info.height,
        })
    }
    return err('too_large')
  } catch {
    return err('invalid')
  } finally {
    active--
  }
}

// The library and block list need only a small square. Make it on demand
// from the checked private WebP so deletion never leaves derivative files.
export async function thumbnail(
  bytes: Uint8Array,
): Promise<PhotoResult<Uint8Array>> {
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) return err('invalid')
  try {
    const small = await sharp(bytes, {
      limitInputPixels: MAX_PIXELS,
      failOn: 'warning',
    })
      .resize({
        width: 192,
        height: 192,
        fit: 'cover',
        withoutEnlargement: true,
      })
      .webp({ quality: 76 })
      .toBuffer()
    return ok(new Uint8Array(small))
  } catch {
    return err('invalid')
  }
}
