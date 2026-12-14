// The guidebook editor's work against a real Postgres: the list (apartment codes, block counts), the editor view, and
// each change with its refusals as field messages.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, expect, test } from 'vitest'
import { db } from '#/flows/access-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import { newId } from '#/shared/ids'
import {
  loadGuideEditor,
  loadGuidesList,
  removeBlock,
  removeGuide,
  saveBlock,
  saveGuide,
  setGuidePublished,
  shiftBlock,
} from './guides-work'

const NOW = new Date('2027-01-10T12:00:00Z')
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const services = () => testServices(NOW).services

const values = {
  title: { en: 'Wi-Fi', bg: 'Wi-Fi' },
  category: 'apartment',
  apartmentId: A10_ID,
  visibility: 'after_check_in',
  sortOrder: 3,
}
const textBlock = (en: string) => ({
  type: 'text',
  content: { body: { en, bg: '' } },
})

async function newGuide(): Promise<string> {
  const saved = await saveGuide(services(), null, values)
  if (!saved.ok) throw new Error(saved.kind)
  return saved.id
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

test('the list shows each guide with its apartment code, status and block count', async () => {
  const id = await newGuide()
  await saveBlock(services(), id, null, textBlock('One'))
  await saveBlock(services(), id, null, textBlock('Two'))

  const view = await loadGuidesList(services())
  expect(view.apartments.map((a) => a.code)).toEqual(['A10', 'A11'])
  expect(view.guides).toEqual([
    expect.objectContaining({
      id,
      slug: 'wi-fi',
      apartmentCode: 'A10',
      status: 'draft',
      blockCount: 2,
      sortOrder: 3,
    }),
  ])
})

test('the editor shows the guide and its blocks; an unknown guide is not found', async () => {
  const id = await newGuide()
  await saveBlock(services(), id, null, textBlock('One'))
  const view = await loadGuideEditor(services(), id)
  expect(view).toMatchObject({
    kind: 'ok',
    guide: { id, title: values.title, status: 'draft', publishedAt: null },
    blocks: [{ type: 'text', content: textBlock('One') }],
  })
  expect(await loadGuideEditor(services(), newId())).toEqual({
    kind: 'not_found',
  })
})

test('a refused guide or block comes back as field messages', async () => {
  const bad = await saveGuide(services(), null, {
    ...values,
    title: { en: '', bg: 'Само' },
  })
  expect(bad).toEqual({
    ok: false,
    kind: 'invalid',
    issues: { title: 'Write the English title.' },
  })
  const id = await newGuide()
  const badLink = await saveBlock(services(), id, null, {
    type: 'link_button',
    content: { label: { en: 'Go', bg: '' }, url: 'data:text/html,x' },
  })
  expect(badLink).toMatchObject({ ok: false, kind: 'invalid' })
  expect(badLink.ok ? null : Object.keys(badLink.issues)).toEqual(['url'])
})

test('publish, move, delete a block and delete the guide', async () => {
  const id = await newGuide()
  expect(await setGuidePublished(services(), id, true)).toEqual({
    ok: false,
    kind: 'no_blocks',
    issues: {},
  })
  await saveBlock(services(), id, null, textBlock('One'))
  await saveBlock(services(), id, null, textBlock('Two'))
  expect(await setGuidePublished(services(), id, true)).toEqual({
    ok: true,
    changed: true,
  })
  const view = await loadGuideEditor(services(), id)
  if (view.kind !== 'ok') throw new Error('missing')
  expect(view.guide.publishedAt).toBe(NOW.toISOString())
  expect(view.blocks).toHaveLength(2)
  const [first, second] = view.blocks

  expect(await shiftBlock(services(), id, second.id, 'up')).toEqual({
    ok: true,
    moved: true,
  })
  expect(await removeBlock(services(), id, first.id)).toEqual({ ok: true })
  const after = await loadGuideEditor(services(), id)
  expect(after.kind === 'ok' && after.blocks.map((b) => b.id)).toEqual([
    second.id,
  ])

  expect(await setGuidePublished(services(), id, false)).toEqual({
    ok: true,
    changed: true,
  })
  expect(await removeGuide(services(), id)).toEqual({ ok: true })
  expect(await removeGuide(services(), id)).toEqual({
    ok: false,
    kind: 'not_found',
    issues: {},
  })
})

test('the last visible block of a published guide cannot be deleted', async () => {
  const id = await newGuide()
  await saveBlock(services(), id, null, textBlock('Only'))
  await setGuidePublished(services(), id, true)
  const view = await loadGuideEditor(services(), id)
  if (view.kind !== 'ok') throw new Error('missing')
  expect(await removeBlock(services(), id, view.blocks[0].id)).toEqual({
    ok: false,
    kind: 'last_block',
    issues: {},
  })
})

test('a save behind another save of the same guide answers busy and changes nothing', async () => {
  const id = await newGuide()
  let release = (): void => undefined
  let taken = (): void => undefined
  const isTaken = new Promise<void>((resolve) => {
    taken = resolve
  })
  // Another save holds the guide's row until it commits.
  const holder = db.transaction(async (tx) => {
    await tx.execute(sql`select id from guide where id = ${id} for update`)
    taken()
    await new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await isTaken
  const saved = await saveGuide({ ...services(), lockWaitMs: 200 }, id, {
    ...values,
    title: { en: 'Wi-Fi and TV', bg: '' },
  }).finally(() => release())
  await holder

  expect(saved).toEqual({ ok: false, kind: 'busy', issues: {} })
  const editor = await loadGuideEditor(services(), id)
  expect(editor.kind === 'ok' && editor.guide.title.en).toBe('Wi-Fi')
})

async function editorOf(id: string) {
  const view = await loadGuideEditor(services(), id)
  if (view.kind !== 'ok') throw new Error('missing')
  return view
}

test('a guide save from a page loaded before another save is refused and writes nothing', async () => {
  const id = await newGuide()
  const loadedByBoth = (await editorOf(id)).guide.updatedAt
  const first = await saveGuide(
    services(),
    id,
    { ...values, title: { en: 'Wi-Fi and TV', bg: '' } },
    loadedByBoth,
  )
  await db.execute(sql`truncate audit_log`)

  const stale = await saveGuide(
    services(),
    id,
    { ...values, sortOrder: 9 },
    loadedByBoth,
  )

  expect(first).toMatchObject({ ok: true, changed: true })
  expect(stale).toEqual({ ok: false, kind: 'changed_elsewhere', issues: {} })
  const after = await editorOf(id)
  expect(after.guide).toMatchObject({
    title: { en: 'Wi-Fi and TV', bg: '' },
    sortOrder: 3,
  })
  const rows = await db.execute(sql`select count(*)::int as n from audit_log`)
  expect(rows.rows[0]?.n).toBe(0)
  const reloaded = await saveGuide(
    services(),
    id,
    { ...values, title: { en: 'Wi-Fi and TV', bg: '' }, sortOrder: 9 },
    after.guide.updatedAt,
  )
  expect(reloaded).toMatchObject({ ok: true, changed: true })
})

test('a guide edit answers its new updatedAt, which the same page sends with its next save', async () => {
  const id = await newGuide()
  const loaded = (await editorOf(id)).guide.updatedAt
  const first = await saveGuide(
    services(),
    id,
    { ...values, sortOrder: 5 },
    loaded,
  )
  if (!first.ok || first.updatedAt === null) throw new Error('not saved')
  const reloaded = (await editorOf(id)).guide.updatedAt

  const second = await saveGuide(
    services(),
    id,
    { ...values, sortOrder: 6 },
    first.updatedAt,
  )

  expect(first.updatedAt).toBe(reloaded)
  expect(first.updatedAt).not.toBe(loaded)
  expect(second).toMatchObject({ ok: true, changed: true })
})

test('a guide edit answers the fields as stored, so the form confirms with them and not with what was typed', async () => {
  const id = await newGuide()
  const typed = { ...values, title: { en: '  Wi-Fi and TV ', bg: ' Wi-Fi ' } }

  const changed = await saveGuide(services(), id, typed)
  const unchanged = await saveGuide(services(), id, typed)

  const stored = {
    title: { en: 'Wi-Fi and TV', bg: 'Wi-Fi' },
    category: values.category,
    apartmentId: values.apartmentId,
    visibility: values.visibility,
    sortOrder: values.sortOrder,
  }
  expect(changed).toMatchObject({ ok: true, changed: true, fields: stored })
  expect(unchanged).toMatchObject({ ok: true, changed: false, fields: stored })
  expect((await editorOf(id)).guide).toMatchObject(stored)
})

test('a guide save without what the page loaded still works, and an unchanged stale save is not an error', async () => {
  const id = await newGuide()
  const loaded = (await editorOf(id)).guide.updatedAt
  await saveGuide(services(), id, { ...values, sortOrder: 4 })

  const unchanged = await saveGuide(
    services(),
    id,
    { ...values, sortOrder: 4 },
    loaded,
  )

  expect(unchanged).toMatchObject({ ok: true, changed: false })
})

test('a block save from a page loaded before another save is refused and writes nothing', async () => {
  const id = await newGuide()
  await saveBlock(services(), id, null, textBlock('One'))
  const loadedBlock = (await editorOf(id)).blocks[0]
  const first = await saveBlock(
    services(),
    id,
    loadedBlock.id,
    textBlock('One, edited'),
    loadedBlock.updatedAt,
  )
  await db.execute(sql`truncate audit_log`)

  const stale = await saveBlock(
    services(),
    id,
    loadedBlock.id,
    textBlock('One, edited elsewhere'),
    loadedBlock.updatedAt,
  )

  expect(first).toEqual({ ok: true, changed: true })
  expect(stale).toEqual({ ok: false, kind: 'changed_elsewhere', issues: {} })
  const after = (await editorOf(id)).blocks[0]
  expect(after.content).toEqual(textBlock('One, edited'))
  const rows = await db.execute(sql`select count(*)::int as n from audit_log`)
  expect(rows.rows[0]?.n).toBe(0)
  const reloaded = await saveBlock(
    services(),
    id,
    loadedBlock.id,
    textBlock('Third'),
    after.updatedAt,
  )
  expect(reloaded).toEqual({ ok: true, changed: true })
})
