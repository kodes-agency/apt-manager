import type { GuidePhoto, GuidePhotos } from '#/modules/media'
import { isPhotoKey, MAX_PHOTO_BYTES } from '#/modules/media'
import { err, ok } from '#/shared/result'
/** In memory only. Never resolves a hostname or sends an upload. */
export function fakeGuidePhotos(image: GuidePhoto) {
  const objects = new Map<string, Uint8Array>()
  const fake: GuidePhotos & { objects: typeof objects; down: boolean } = {
    objects,
    down: false,
    thumbnail: async (bytes) =>
      bytes.length ? ok(bytes.slice()) : err('invalid'),
    prepare: async (data) => (data.length ? ok(image) : err('invalid')),
    put: async (key, bytes) => {
      if (!isPhotoKey(key) || !bytes.length || bytes.length > MAX_PHOTO_BYTES)
        return err('invalid')
      if (fake.down) return err('unavailable')
      objects.set(key, bytes.slice())
      return ok(undefined)
    },
    get: async (key) => {
      if (!isPhotoKey(key)) return err('invalid')
      if (fake.down) return err('unavailable')
      const saved = objects.get(key)
      return saved ? ok(saved.slice()) : err('missing')
    },
    remove: async (key) => {
      if (!isPhotoKey(key)) return err('invalid')
      if (fake.down) return err('unavailable')
      objects.delete(key)
      return ok(undefined)
    },
  }
  return fake
}
