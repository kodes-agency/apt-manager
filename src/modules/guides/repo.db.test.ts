// The guidebook repo against a real Postgres: guides and blocks (create, edit, reorder, delete), publish and
// unpublish, the unique slug, the guest reads, and the audit rows (field names only, never a title or a text).
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { newId } from '#/shared/ids'
import {
  MAX_BLOCKS_PER_GUIDE,
  addBlock,
  createGuide,
  deleteBlock,
  deleteGuide,
  getGuide,
  getPublishedGuideBySlug,
  listGuides,
  listGuidesByIds,
  listPublishedGuides,
  moveBlock,
  publishGuide,
  unpublishGuide,
  updateBlock,
  updateGuide,
} from './repo'

const db = drizzle(inject('databaseUrl'))
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const A11_ID = '019b0000-0000-7000-8000-000000000a11'
const NOW = new Date('2027-01-10T12:00:00Z')
const WIFI_PASSWORD = 'expo-2026-secret'

const shared = {
  title: { en: 'Getting here', bg: 'Как да стигнете' },
  category: 'area',
  apartmentId: null,
  visibility: 'before_check_in',
  sortOrder: 1,
} as const

const text = (en: string) => ({
  type: 'text',
  content: { body: { en, bg: '' } },
})

async function made(value: unknown = shared): Promise<string> {
  const result = await createGuide(db, value)
  if (!result.ok) throw new Error(result.error.kind)
  return result.value.id
}

test('the guide version advances even when a previous write is ahead of the clock', async () => {
  const id = await made()
  const previous = new Date('2100-01-01T00:00:00.000Z')
  await db.execute(
    sql`update guide set updated_at = ${previous} where id = ${id}`,
  )
  const result = await updateGuide(
    db,
    id,
    { ...shared, sortOrder: 2 },
    { expectedUpdatedAt: previous },
  )
  if (!result.ok) throw new Error(result.error.kind)
  expect(result.value.updatedAt.getTime()).toBeGreaterThan(previous.getTime())
  expect(
    await updateGuide(db, id, shared, { expectedUpdatedAt: previous }),
  ).toMatchObject({ ok: false, error: { kind: 'changed_elsewhere' } })
})

async function auditRows() {
  const rows = await db.execute(
    sql`select action, subject_type, subject_id, details from audit_log order by at, id`,
  )
  return rows.rows
}

beforeEach(async () => {
  await db.execute(sql`delete from guide`)
  await db.execute(sql`truncate audit_log`)
})

afterAll(async () => {
  await db.execute(sql`delete from guide`)
  await db.execute(sql`truncate audit_log`)
  await db.$client.end()
})

describe('guides', () => {
  test('creating a guide makes a draft with a slug from the English title, and audits it', async () => {
    const result = await createGuide(db, shared)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.slug).toBe('getting-here')
    const record = await getGuide(db, result.value.id)
    expect(record).toMatchObject({
      slug: 'getting-here',
      title: shared.title,
      category: 'area',
      apartmentId: null,
      visibility: 'before_check_in',
      status: 'draft',
      publishedAt: null,
      blocks: [],
    })
    expect(await auditRows()).toEqual([
      {
        action: 'guide_created',
        subject_type: 'guide',
        subject_id: result.value.id,
        details: { guideId: result.value.id },
      },
    ])
  })

  test('a second guide with the same English title gets a numbered slug', async () => {
    await made()
    const second = await createGuide(db, { ...shared, category: 'building' })
    expect(second.ok && second.value.slug).toBe('getting-here-2')
  })

  test('a check-out guide is stored with its category (migration 0015)', async () => {
    const id = await made({
      ...shared,
      title: { en: 'Before you leave', bg: 'Преди да тръгнете' },
      category: 'check_out',
      visibility: 'after_check_in',
    })
    expect(await getGuide(db, id)).toMatchObject({ category: 'check_out' })
  })

  test('an invalid guide and an unknown apartment are refused', async () => {
    const invalid = await createGuide(db, { ...shared, category: 'garden' })
    expect(invalid).toMatchObject({ ok: false, error: { kind: 'invalid' } })
    const unknown = await createGuide(db, { ...shared, apartmentId: newId() })
    expect(unknown).toEqual({ ok: false, error: { kind: 'unknown_apartment' } })
    expect(await listGuides(db)).toEqual([])
  })

  test('an edit audits the changed field names; a new English title gives a new slug', async () => {
    const id = await made()
    await db.execute(sql`truncate audit_log`)
    const result = await updateGuide(db, id, {
      ...shared,
      title: { en: 'Find the building', bg: shared.title.bg },
      apartmentId: A10_ID,
      sortOrder: 5,
    })
    expect(result).toEqual({
      ok: true,
      value: {
        changed: true,
        slug: 'find-the-building',
        updatedAt: expect.any(Date),
        fields: {
          ...shared,
          title: { en: 'Find the building', bg: shared.title.bg },
          apartmentId: A10_ID,
          sortOrder: 5,
        },
      },
    })
    const rows = await auditRows()
    expect(rows).toEqual([
      {
        action: 'guide_changed',
        subject_type: 'guide',
        subject_id: id,
        details: {
          guideId: id,
          fields: ['title', 'apartment_id', 'sort_order'],
        },
      },
    ])
    expect(JSON.stringify(rows)).not.toContain('Find the building')
  })

  test('an edit that changes nothing writes nothing', async () => {
    const id = await made()
    await db.execute(sql`truncate audit_log`)
    expect(await updateGuide(db, id, shared)).toEqual({
      ok: true,
      value: {
        changed: false,
        slug: 'getting-here',
        updatedAt: expect.any(Date),
        fields: shared,
      },
    })
    expect(await auditRows()).toEqual([])
  })

  test('a Bulgarian title change keeps the slug', async () => {
    const id = await made()
    const result = await updateGuide(db, id, {
      ...shared,
      title: { en: shared.title.en, bg: 'Пътят' },
    })
    expect(result.ok && result.value.slug).toBe('getting-here')
  })

  test('editing or deleting a guide that does not exist is refused', async () => {
    expect(await updateGuide(db, newId(), shared)).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await deleteGuide(db, newId())).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
  })

  test('publishing needs a block; unpublishing takes it back to draft', async () => {
    const id = await made()
    expect(await publishGuide(db, id, NOW)).toEqual({
      ok: false,
      error: { kind: 'no_blocks' },
    })
    await addBlock(db, id, text('Take tram 5.'))
    expect(await publishGuide(db, id, NOW)).toEqual({
      ok: true,
      value: { changed: true },
    })
    expect(await getGuide(db, id)).toMatchObject({
      status: 'published',
      publishedAt: NOW,
    })
    expect(await publishGuide(db, id, NOW)).toEqual({
      ok: true,
      value: { changed: false },
    })
    expect(await unpublishGuide(db, id)).toEqual({
      ok: true,
      value: { changed: true },
    })
    expect(await getGuide(db, id)).toMatchObject({
      status: 'draft',
      publishedAt: null,
    })
    const actions = (await auditRows()).map((row) => row.action)
    expect(actions).toEqual([
      'guide_created',
      'guide_changed',
      'guide_published',
      'guide_unpublished',
    ])
  })

  test('publishing and unpublishing keep the version: a details save loaded before either goes through', async () => {
    const id = await made()
    await addBlock(db, id, text('Take tram 5.'))
    const loaded = await getGuide(db, id)
    if (loaded === null) throw new Error('get failed')
    await publishGuide(db, id, NOW)
    expect(
      await updateGuide(
        db,
        id,
        { ...shared, sortOrder: 2 },
        { expectedUpdatedAt: loaded.updatedAt },
      ),
    ).toMatchObject({ ok: true, value: { changed: true } })
    const saved = await getGuide(db, id)
    if (saved === null) throw new Error('get failed')
    await unpublishGuide(db, id)
    expect((await getGuide(db, id))?.updatedAt).toEqual(saved.updatedAt)
    expect(
      await updateGuide(
        db,
        id,
        { ...shared, sortOrder: 3 },
        { expectedUpdatedAt: saved.updatedAt },
      ),
    ).toMatchObject({ ok: true, value: { changed: true } })
  })

  test('a video block alone cannot be published', async () => {
    const id = await made()
    await db.execute(sql`
      insert into guide_block (id, guide_id, sort_order, type, content)
      values (${newId()}, ${id}, 0, 'video', '{}'::jsonb)`)
    expect(await publishGuide(db, id, NOW)).toEqual({
      ok: false,
      error: { kind: 'no_blocks' },
    })
    expect((await getGuide(db, id))?.blocks).toEqual([
      expect.objectContaining({ type: 'video', content: null }),
    ])
  })

  test('deleting a guide removes its blocks, unlinks an access point and is audited', async () => {
    const id = await made()
    await addBlock(db, id, text('x'))
    const pointId = newId()
    await db.execute(sql`
      insert into access_point (id, name, kind, method, guide_id)
      values (${pointId}, 'Gate', 'building_entrance', 'instructions', ${id})`)
    expect(await deleteGuide(db, id)).toEqual({ ok: true, value: undefined })
    expect(await getGuide(db, id)).toBeNull()
    const blocks = await db.execute(
      sql`select count(*)::int as n from guide_block where guide_id = ${id}`,
    )
    expect(blocks.rows[0]?.n).toBe(0)
    const point = await db.execute(
      sql`select guide_id from access_point where id = ${pointId}`,
    )
    expect(point.rows[0]?.guide_id).toBeNull()
    expect((await auditRows()).at(-1)).toMatchObject({
      action: 'guide_deleted',
      details: { guideId: id },
    })
    await db.execute(sql`delete from access_point where id = ${pointId}`)
  })
})

describe('blocks', () => {
  test('blocks are added at the end, edited, moved up and down, and deleted', async () => {
    const id = await made()
    const first = await addBlock(db, id, text('One'))
    const second = await addBlock(db, id, {
      type: 'info_card',
      content: { label: { en: 'Wi-Fi', bg: '' }, value: WIFI_PASSWORD },
    })
    const third = await addBlock(db, id, {
      type: 'link_button',
      content: {
        label: { en: 'Open in Maps', bg: '' },
        url: 'https://maps.app.goo.gl/x',
      },
    })
    if (!first.ok || !second.ok || !third.ok) throw new Error('add failed')
    const order = async () =>
      ((await getGuide(db, id))?.blocks ?? []).map((block) => block.id)
    expect(await order()).toEqual([
      first.value.id,
      second.value.id,
      third.value.id,
    ])

    expect(await moveBlock(db, id, third.value.id, 'up')).toEqual({
      ok: true,
      value: { moved: true },
    })
    expect(await order()).toEqual([
      first.value.id,
      third.value.id,
      second.value.id,
    ])
    expect(await moveBlock(db, id, first.value.id, 'up')).toEqual({
      ok: true,
      value: { moved: false },
    })
    expect(await moveBlock(db, id, second.value.id, 'down')).toEqual({
      ok: true,
      value: { moved: false },
    })

    expect(
      await updateBlock(db, id, first.value.id, text('One, edited')),
    ).toEqual({ ok: true, value: { changed: true } })
    expect(
      await updateBlock(db, id, first.value.id, text('One, edited')),
    ).toEqual({ ok: true, value: { changed: false } })
    const edited = await getGuide(db, id)
    expect(edited?.blocks[0]?.content).toEqual(text('One, edited'))

    expect(await deleteBlock(db, id, third.value.id)).toEqual({
      ok: true,
      value: undefined,
    })
    expect(await order()).toEqual([first.value.id, second.value.id])

    const rows = await auditRows()
    expect(rows.filter((row) => row.action === 'guide_changed')).toHaveLength(6)
    for (const row of rows.filter((r) => r.action === 'guide_changed'))
      expect(row.details).toEqual({ guideId: id, fields: ['blocks'] })
    expect(JSON.stringify(rows)).not.toContain(WIFI_PASSWORD)
  })

  test('a move keeps every block version: an edit loaded before it goes through', async () => {
    const id = await made()
    for (const body of ['One', 'Two', 'Three'])
      await addBlock(db, id, text(body))
    const loaded = await getGuide(db, id)
    if (loaded === null) throw new Error('get failed')
    const [first, , third] = loaded.blocks
    expect(await moveBlock(db, id, first.id, 'down')).toEqual({
      ok: true,
      value: { moved: true },
    })
    const after = await getGuide(db, id)
    const versions = (blocks: readonly { id: string; updatedAt: Date }[]) =>
      Object.fromEntries(blocks.map((b) => [b.id, b.updatedAt.getTime()]))
    expect(versions(after?.blocks ?? [])).toEqual(versions(loaded.blocks))
    for (const block of [first, third])
      expect(
        await updateBlock(db, id, block.id, text('Edited'), {
          expectedUpdatedAt: block.updatedAt,
        }),
      ).toEqual({ ok: true, value: { changed: true } })
  })

  test('an unsafe link and an unknown block are refused', async () => {
    const id = await made()
    const unsafe = await addBlock(db, id, {
      type: 'link_button',
      content: { label: { en: 'Go', bg: '' }, url: 'javascript:alert(1)' },
    })
    expect(unsafe).toMatchObject({
      ok: false,
      error: { kind: 'invalid', issues: [{ field: 'url' }] },
    })
    expect(await addBlock(db, newId(), text('x'))).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await updateBlock(db, id, newId(), text('x'))).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await deleteBlock(db, id, newId())).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await moveBlock(db, id, newId(), 'up')).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
  })

  test('a block of another guide cannot be edited through this one', async () => {
    const one = await made()
    const other = await made({ ...shared, title: { en: 'Other', bg: '' } })
    const block = await addBlock(db, other, text('Theirs'))
    if (!block.ok) throw new Error('add failed')
    expect(await updateBlock(db, one, block.value.id, text('Mine'))).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await deleteBlock(db, one, block.value.id)).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
  })

  test(`a guide holds at most ${MAX_BLOCKS_PER_GUIDE} blocks`, async () => {
    const id = await made()
    for (let i = 0; i < MAX_BLOCKS_PER_GUIDE; i += 1) {
      await db.execute(sql`
        insert into guide_block (id, guide_id, sort_order, type, content)
        values (${newId()}, ${id}, ${i}, 'text', ${JSON.stringify({ body: { en: 'x', bg: '' } })}::jsonb)`)
    }
    expect(await addBlock(db, id, text('one too many'))).toEqual({
      ok: false,
      error: { kind: 'too_many_blocks' },
    })
  })
})

describe('guest reads', () => {
  test('published guides by place: shared ones always, an apartment only its own', async () => {
    const sharedId = await made()
    const a10 = await made({
      ...shared,
      title: { en: 'A10 notes', bg: '' },
      category: 'apartment',
      apartmentId: A10_ID,
    })
    const a11 = await made({
      ...shared,
      title: { en: 'A11 notes', bg: '' },
      category: 'apartment',
      apartmentId: A11_ID,
    })
    const draft = await made({ ...shared, title: { en: 'Draft', bg: '' } })
    for (const id of [sharedId, a10, a11, draft])
      await addBlock(db, id, text('x'))
    for (const id of [sharedId, a10, a11]) await publishGuide(db, id, NOW)

    const ids = (list: readonly { readonly id: string }[]) =>
      list.map((g) => g.id).sort()
    expect(ids(await listPublishedGuides(db, A10_ID))).toEqual(
      [sharedId, a10].sort(),
    )
    expect(ids(await listPublishedGuides(db, null))).toEqual([sharedId])
    expect(await getPublishedGuideBySlug(db, 'draft')).toBeNull()
    expect(
      (await getPublishedGuideBySlug(db, 'a10-notes'))?.blocks,
    ).toHaveLength(1)
    expect(ids(await listGuidesByIds(db, [draft, a10]))).toEqual(
      [draft, a10].sort(),
    )
    expect(await listGuidesByIds(db, [])).toEqual([])
  })
})

describe('slugs under parallel saves', () => {
  test('parallel creates of the same title all succeed with distinct slugs', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => createGuide(db, shared)),
    )
    const slugs = results.map((r) => (r.ok ? r.value.slug : r.error.kind))
    expect(new Set(slugs).size).toBe(5)
    expect(slugs.every((slug) => slug.startsWith('getting-here'))).toBe(true)
  })

  test('parallel renames to the same title all succeed with distinct slugs', async () => {
    const ids = await Promise.all(
      ['One', 'Two', 'Three'].map((en) =>
        made({ ...shared, title: { en, bg: '' } }),
      ),
    )
    const results = await Promise.all(
      ids.map((id) =>
        updateGuide(db, id, { ...shared, title: { en: 'Same', bg: '' } }),
      ),
    )
    const slugs = results.map((r) => (r.ok ? r.value.slug : r.error.kind))
    expect(new Set(slugs).size).toBe(3)
  })
})

describe('the last block of a published guide', () => {
  test('cannot be deleted while published; can once it is a draft', async () => {
    const id = await made()
    const added = await addBlock(db, id, text('Walk north'))
    if (!added.ok) throw new Error('add failed')
    await publishGuide(db, id, NOW)
    expect(await deleteBlock(db, id, added.value.id)).toEqual({
      ok: false,
      error: { kind: 'last_block' },
    })
    expect((await getGuide(db, id))?.blocks).toHaveLength(1)
    await unpublishGuide(db, id)
    expect((await deleteBlock(db, id, added.value.id)).ok).toBe(true)
  })

  test('a published guide may lose a block while another stays', async () => {
    const id = await made()
    const first = await addBlock(db, id, text('One'))
    await addBlock(db, id, text('Two'))
    if (!first.ok) throw new Error('add failed')
    await publishGuide(db, id, NOW)
    expect((await deleteBlock(db, id, first.value.id)).ok).toBe(true)
  })

  test('a published guide with no visible block is not read for guests', async () => {
    const id = await made()
    await addBlock(db, id, text('One'))
    await publishGuide(db, id, NOW)
    await db.execute(sql`delete from guide_block where guide_id = ${id}`)
    expect(await getPublishedGuideBySlug(db, 'getting-here')).toBeNull()
    expect(await listPublishedGuides(db, null)).toEqual([])
  })
})
