import { randomUUID } from 'node:crypto'
import {
  guideExists,
  referencedGuidePhotos,
} from '#/modules/guides/index.server'
import { MAX_PHOTO_UPLOAD, photoKey } from '#/modules/media'
import type { PhotoResult } from '#/modules/media'
import {
  registerGuidePhoto,
  lockOldGuidePhotos,
  findGuidePhoto,
  retireGuidePhotos,
  deferGuidePhoto,
  forgetGuidePhoto,
} from '#/modules/media/index.server'
import { isRowId } from '#/shared/ids'
import { ok, err } from '#/shared/result'
import type { AppServices } from './services'

type Deps = Pick<AppServices, 'db' | 'guidePhotos' | 'now'>

// A prepared upload has no guest-facing URL until a successful block save.
// Write its cleanup record first. Even a failed PUT or a lost response leaves
// a durable handle that the next sweep can retry without listing the bucket.
export async function saveGuidePhoto(
  deps: Deps,
  guideId: string,
  jpeg: Uint8Array,
): Promise<PhotoResult<string>> {
  const store = deps.guidePhotos
  if (!store) return err('unavailable')
  if (!jpeg.byteLength) return err('invalid')
  if (jpeg.byteLength > MAX_PHOTO_UPLOAD) return err('too_large')
  if (!isRowId(guideId) || !(await guideExists(deps.db, guideId)))
    return err('missing')
  const ready = await store.prepare(jpeg)
  if (!ready.ok) return ready
  const id = randomUUID()
  const key = photoKey(guideId, id)
  if (!key) return err('invalid')
  await registerGuidePhoto(deps.db, id, key, ready.value, deps.now())
  const saved = await store.put(key, ready.value.bytes)
  return saved.ok ? ok(id) : saved
}

// Call only after checking owner access or current guest visibility and membership.
export async function readGuidePhoto(
  deps: Deps,
  guideId: string,
  id: string,
  thumbnail = false,
): Promise<PhotoResult<Uint8Array>> {
  const record = await findGuidePhoto(deps.db, guideId, id)
  if (!record) return err('missing')
  if (!deps.guidePhotos) return err('unavailable')
  const image = await deps.guidePhotos.get(record.key)
  if (!image.ok || image.value.byteLength !== record.bytes)
    return err('unavailable')
  return thumbnail ? deps.guidePhotos.thumbnail(image.value) : image
}

const UPLOAD_GRACE_MS = 24 * 60 * 60 * 1000
const BATCH_SIZE = 30

// Lock before checking references. A block save that won the lock is visible
// under READ COMMITTED. A later one sees deleted_at and asks for a fresh upload.
export async function removeUnusedPhotos(deps: Deps) {
  const store = deps.guidePhotos
  if (!store) return { removed: 0, failed: 0 }
  const now = deps.now()
  const unused = await deps.db.transaction(async (tx) => {
    const rows = await lockOldGuidePhotos(
      tx,
      new Date(now.getTime() - UPLOAD_GRACE_MS),
    )
    if (!rows.length) return []
    const used = await referencedGuidePhotos(tx)
    const batch = rows.filter((row) => !used.has(row.id)).slice(0, BATCH_SIZE)
    await retireGuidePhotos(
      tx,
      batch.map((p) => p.id),
      now,
    )
    return batch
  })
  let removed = 0
  let failed = 0
  for (const file of unused) {
    const deleted = await store.remove(file.key)
    if (!deleted.ok) {
      // Move only attempted failures to the back so two bad keys can never
      // block the remaining files on every daily run.
      await deferGuidePhoto(deps.db, file.id, deps.now())
      failed++
      // A provider outage should not consume the daily job's entire deadline.
      if (failed === 2) break
      continue
    }
    await forgetGuidePhoto(deps.db, file.id)
    removed++
  }
  return { removed, failed }
}
