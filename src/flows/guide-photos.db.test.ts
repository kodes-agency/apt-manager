import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, test, expect, inject } from 'vitest'
import {
  createGuide,
  addBlock,
  deleteBlock,
  deleteGuide,
  getGuide,
  updateBlock,
} from '#/modules/guides/index.server'
import { MAX_GUIDE_PHOTOS } from '#/modules/media'
import { err } from '#/shared/result'
import { fakeGuidePhotos } from '#/integrations/fakes/guide-photos'
import {
  saveGuidePhoto,
  removeUnusedPhotos,
  readGuidePhoto,
} from './guide-photos'

const db = drizzle(inject('databaseUrl'))
const now = () => new Date('2027-01-03T08:00:00Z')
const later = () => new Date('2027-01-06T08:00:00Z')
const photo = { bytes: Uint8Array.of(9, 8, 7), width: 300, height: 180 }
const caption = { en: 'Beside the lift', bg: '' }
const picture = (mediaId: string) => ({
  type: 'photo',
  content: { mediaId, caption },
})
const steps = (mediaId: string) => ({
  type: 'steps',
  content: { steps: [{ text: caption, mediaId }] },
})
async function draft() {
  const made = await createGuide(db, {
    title: caption,
    category: 'entrance',
    visibility: 'before_check_in',
    apartmentId: null,
    sortOrder: 1,
  })
  if (!made.ok) throw Error(made.error.kind)
  return made.value.id
}
function setup() {
  const guidePhotos = fakeGuidePhotos(photo)
  return { db, now, guidePhotos }
}
async function upload(deps: ReturnType<typeof setup>, guideId: string) {
  const result = await saveGuidePhoto(deps, guideId, photo.bytes)
  if (!result.ok) throw Error(result.error)
  return result.value
}
beforeEach(async () => {
  await db.execute(sql`delete from guide`)
  await db.execute(sql`delete from media where purpose='guide'`)
})
afterAll(() => db.$client.end())

test('an image is bound to the guide it was prepared for, even before publication', async () => {
  const deps = setup(),
    guide = await draft(),
    other = await draft()
  const id = await upload(deps, guide)
  expect(await readGuidePhoto(deps, guide, id)).toEqual({
    ok: true,
    value: photo.bytes,
  })
  expect((await readGuidePhoto(deps, other, id)).ok).toBe(false)
  expect(await addBlock(db, other, picture(id))).toMatchObject({
    ok: false,
    error: { kind: 'photo_unavailable' },
  })
  expect((await addBlock(db, guide, steps(crypto.randomUUID()))).ok).toBe(false)
  const added = await addBlock(db, guide, picture(id))
  if (!added.ok) throw Error(added.error.kind)
  const foreign = await upload(deps, other)
  expect(
    (await updateBlock(db, guide, added.value.id, steps(foreign))).ok,
  ).toBe(false)
  expect((await getGuide(db, guide))?.blocks[0].content).toEqual(picture(id))
  expect((await updateBlock(db, guide, added.value.id, steps(id))).ok).toBe(
    true,
  )
  expect((await getGuide(db, guide))?.blocks[0].content).toEqual(steps(id))
  await db.execute(
    sql`update media set purpose='problem_report' where id=${id}`,
  )
  expect((await readGuidePhoto(deps, guide, id)).ok).toBe(false)
  expect((await addBlock(db, guide, picture(id))).ok).toBe(false)
})

test('the guide limit counts distinct photos in all blocks, permitting reuse and replacement', async () => {
  const deps = setup()
  const guide = await draft()
  const list = (ids: string[]) => ({
    type: 'steps',
    content: { steps: ids.map((mediaId) => ({ text: caption, mediaId })) },
  })
  const ids = []
  for (let i = 0; i < MAX_GUIDE_PHOTOS; i++) ids.push(await upload(deps, guide))
  const extra = await upload(deps, guide)
  const half = Math.floor(ids.length / 2)
  expect((await addBlock(db, guide, list(ids.slice(0, half)))).ok).toBe(true)
  const last = await addBlock(db, guide, list(ids.slice(half)))
  if (!last.ok) throw Error(last.error.kind)
  expect((await addBlock(db, guide, picture(ids[0]))).ok).toBe(true)
  expect(await addBlock(db, guide, picture(extra))).toMatchObject({
    ok: false,
    error: { kind: 'too_many_photos' },
  })
  expect(
    await updateBlock(
      db,
      guide,
      last.value.id,
      list([...ids.slice(half), extra]),
    ),
  ).toMatchObject({
    ok: false,
    error: { kind: 'too_many_photos' },
  })
  expect(
    (
      await updateBlock(
        db,
        guide,
        last.value.id,
        list([...ids.slice(half + 1), extra]),
      )
    ).ok,
  ).toBe(true)
})

test('old abandoned, replaced and deleted photos are collected, shared and draft references survive', async () => {
  const deps = setup(),
    guide = await draft()
  const first = await upload(deps, guide),
    second = await upload(deps, guide),
    abandoned = await upload(deps, guide)
  const a = await addBlock(db, guide, picture(first))
  const b = await addBlock(db, guide, steps(first))
  if (!a.ok || !b.ok) throw Error('refused')
  await updateBlock(db, guide, a.value.id, picture(second))
  expect(await removeUnusedPhotos(deps)).toEqual({ removed: 0, failed: 0 })
  const time = { ...deps, now: later }
  expect(await removeUnusedPhotos(time)).toEqual({ removed: 1, failed: 0 })
  expect((await addBlock(db, guide, picture(abandoned))).ok).toBe(false)
  expect((await readGuidePhoto(deps, guide, first)).ok).toBe(true)
  expect((await readGuidePhoto(deps, guide, second)).ok).toBe(true)
  await deleteBlock(db, guide, b.value.id)
  expect(await removeUnusedPhotos(time)).toEqual({ removed: 1, failed: 0 })
  expect((await readGuidePhoto(deps, guide, first)).ok).toBe(false)
  await deleteGuide(db, guide)
  expect(await removeUnusedPhotos(time)).toEqual({ removed: 1, failed: 0 })
  expect(deps.guidePhotos.objects.size).toBe(0)
})

test('permanently failing objects do not block later unused uploads', async () => {
  const deps = setup()
  const guideId = await draft()
  for (let i = 0; i < 3; i++) await upload(deps, guideId)
  const blocked = new Set<string>()
  const time = {
    ...deps,
    now: later,
    guidePhotos: {
      ...deps.guidePhotos,
      remove: async (key: string) => {
        if (blocked.size < 2) blocked.add(key)
        return blocked.has(key)
          ? err('unavailable' as const)
          : deps.guidePhotos.remove(key)
      },
    },
  }
  expect(await removeUnusedPhotos(time)).toEqual({ removed: 0, failed: 2 })
  expect(await removeUnusedPhotos(time)).toEqual({ removed: 1, failed: 2 })
  expect(deps.guidePhotos.objects.size).toBe(2)
})

test('a provider outage cannot erase a guide and a failed object deletion retries', async () => {
  const deps = setup(),
    guide = await draft()
  const id = await upload(deps, guide)
  const stored = await addBlock(db, guide, picture(id))
  if (!stored.ok) throw Error('refused')
  deps.guidePhotos.down = true
  expect(await readGuidePhoto(deps, guide, id)).toEqual({
    ok: false,
    error: 'unavailable',
  })
  expect((await saveGuidePhoto(deps, guide, photo.bytes)).ok).toBe(false)
  expect((await getGuide(db, guide))?.blocks[0].content).toEqual(picture(id))
  await deleteGuide(db, guide)
  const time = { ...deps, now: later }
  expect((await removeUnusedPhotos(time)).failed).toBeGreaterThan(0)
  expect(deps.guidePhotos.objects.size).toBe(1)
  deps.guidePhotos.down = false
  expect((await removeUnusedPhotos(time)).failed).toBe(0)
  expect(deps.guidePhotos.objects.size).toBe(0)
})
