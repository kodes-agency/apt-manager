import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm'
import type { AppDb } from '#/platform/db/client'
import { isPhotoKey, photoKey } from './index'
import type { GuidePhoto } from './index'
import { media } from './schema'

export async function registerGuidePhoto(
  db: AppDb,
  id: string,
  key: string,
  photo: GuidePhoto,
  now: Date,
) {
  if (!isPhotoKey(key)) throw Error('Invalid guide photo key')
  await db.insert(media).values({
    id,
    objectKey: key,
    purpose: 'guide',
    kind: 'image',
    contentType: 'image/webp',
    width: photo.width,
    height: photo.height,
    bytes: photo.bytes.byteLength,
    createdAt: now,
    updatedAt: now,
  })
}

const guideImages = and(
  eq(media.purpose, 'guide'),
  eq(media.kind, 'image'),
  eq(media.contentType, 'image/webp'),
)
const available = and(guideImages, isNull(media.deletedAt))

export async function findGuidePhoto(db: AppDb, guideId: string, id: string) {
  const key = photoKey(guideId, id)
  if (!key) return null
  const rows = await db
    .select({ key: media.objectKey, bytes: media.bytes })
    .from(media)
    .where(and(available, eq(media.id, id), eq(media.objectKey, key)))
  return rows.at(0) ?? null
}

// Under the guide lock. Pin each referenced row until the new block commits so
// cleanup cannot mistake a photo being attached for an abandoned upload.
export async function lockGuidePhotos(
  db: AppDb,
  guideId: string,
  ids: readonly string[],
) {
  const wanted = [...new Set(ids)]
  if (!wanted.length) return true
  const rows = await db
    .select({ id: media.id, key: media.objectKey })
    .from(media)
    .where(and(available, inArray(media.id, wanted)))
    .orderBy(asc(media.id))
    .for('update')
  return (
    rows.length === wanted.length &&
    rows.every((row) => photoKey(guideId, row.id) === row.key)
  )
}

// The daily sweep holds these locks only through its reference check. It marks
// before contacting storage, so a failed deletion can safely retry tomorrow.
export async function lockOldGuidePhotos(db: AppDb, before: Date) {
  const candidates = await db
    .select({ id: media.id, key: media.objectKey })
    .from(media)
    .where(
      and(
        guideImages,
        or(isNotNull(media.deletedAt), lt(media.createdAt, before)),
      ),
    )
    .orderBy(asc(media.updatedAt), asc(media.id))
    .for('update', { skipLocked: true })
  return candidates.filter(
    ({ id, key }) => isPhotoKey(key) && key.endsWith('/' + id + '.webp'),
  )
}
export async function retireGuidePhotos(db: AppDb, ids: string[], now: Date) {
  if (!ids.length) return
  await db
    .update(media)
    .set({
      // Preserve queue order until we actually attempt each deletion.
      updatedAt: media.updatedAt,
      deletedAt: sql`coalesce(${media.deletedAt},${now.toISOString()}::timestamptz)`,
    })
    .where(and(guideImages, inArray(media.id, ids)))
}
export async function deferGuidePhoto(db: AppDb, id: string, now: Date) {
  await db
    .update(media)
    .set({ updatedAt: now })
    .where(and(guideImages, isNotNull(media.deletedAt), eq(media.id, id)))
}
export async function forgetGuidePhoto(db: AppDb, id: string) {
  await db
    .delete(media)
    .where(and(guideImages, isNotNull(media.deletedAt), eq(media.id, id)))
}
