import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  addBlock,
  createGuide,
  publishGuide,
  updateGuide,
  unpublishGuide,
  updateBlock,
} from '#/modules/guides/index.server'
import {
  A10_ID,
  A11_ID,
  CHECK_OUT,
  db,
  cipher,
  insertStay,
  insertPoint,
  resetTables,
  completeCheckIn,
  releaseCheckIn,
  updateStay,
} from '#/flows/access-flows.test-support'
import { testServices, putStayTimes } from '#/flows/scheduled/jobs.test-support'
import { loadGuestHomeAnswer } from './home-work'
import { loadGuestAccessAnswer } from './access-work'
import { loadGuestGuideAnswer } from './guides-work'

const now = new Date('2027-01-09T10:00:00Z')
const linkUntil = CHECK_OUT.getTime() + 100_000
const text = (en: string) => ({ en, bg: '' })
const building = {
  type: 'arrival',
  content: {
    address: text('Example location'),
    entrance: text('Example gate'),
    pin: '1.2,3.4',
    parkingPin: '5.6,7.8',
    car: text('Parking text'),
    taxi: text('Taxi text'),
    transit: text(''),
    airport: text(''),
  },
}
const door = (en: string) => ({ type: 'door', content: { body: text(en) } })
const settings = (
  title: string,
  apartmentId: string | null,
  sortOrder = 0,
) => ({
  title: text(title),
  category: 'entrance',
  apartmentId,
  visibility: apartmentId ? 'after_check_in' : 'before_check_in',
  sortOrder,
})
async function make(
  title: string,
  apartmentId: string | null = null,
  order = 0,
) {
  const values = settings(title, apartmentId, order)
  const guide = await createGuide(db, values)
  if (!guide.ok) throw new Error(guide.error.kind)
  const id = guide.value.id
  const block = await addBlock(
    db,
    id,
    apartmentId ? door(title + ' note') : building,
  )
  if (!block.ok) throw new Error(block.error.kind)
  expect((await publishGuide(db, id, now)).ok).toBe(true)
  return { id, values, blockId: block.value.id }
}
const servicesAt = (at: Date) => testServices(at, { db, cipher }).services
async function read(
  stayId: string,
  held = false,
  expires = linkUntil,
  at = now,
) {
  const input = { stayId, held, linkUntil: expires }
  const services = servicesAt(at)
  const home = await loadGuestHomeAnswer(services, input)
  const access = await loadGuestAccessAnswer(services, input)
  if (home.kind !== 'ok' || access.kind !== 'ok')
    throw new Error('missing stay')
  expect(access.view.arrival ?? null).toEqual(home.arrival)
  return home.arrival
}
beforeEach(async () => {
  await resetTables()
  await db.execute(sql`delete from guide`)
  await putStayTimes()
})
afterAll(async () => {
  await resetTables()
  await db.execute(sql`delete from guide`)
  await db.$client.end()
})

describe('Featured directions', () => {
  test('shared summary on first visit, with only the assigned door once released and no private data in the summary', async () => {
    await make('Arrival')
    await make('One', A10_ID)
    await make('Two', A11_ID)
    const pending = await insertStay({ apartmentId: null })
    const unplaced = await read(pending.id)
    expect(unplaced).toMatchObject({
      building: { pin: '1.2,3.4', slug: 'arrival' },
      apartment: null,
      door: null,
    })
    expect(JSON.stringify(unplaced)).not.toContain('Parking text')
    const { id } = await insertStay({ apartmentId: A10_ID })
    expect(await read(id)).toMatchObject({
      apartment: { floor: 3 },
      door: null,
      until: CHECK_OUT.getTime(),
    })
    await completeCheckIn(id, now)
    const arrival = await read(id)
    expect(arrival?.door).toMatchObject({ slug: 'one', body: text('One note') })
    expect(JSON.stringify(arrival)).not.toContain('Two note')
    const opened = { stayId: id, held: false, linkUntil }
    const guide = await loadGuestGuideAnswer(servicesAt(now), opened, 'arrival')
    expect(guide).toMatchObject({ kind: 'ok', guide: { arrival } })
    expect(await loadGuestGuideAnswer(servicesAt(now), opened, 'two')).toEqual({
      kind: 'not_found',
    })
    await db.execute(sql`update stay set apartment_id=${A11_ID} where id=${id}`)
    expect((await read(id))?.door?.slug).toBe('two')
    const released = await insertStay({ apartmentId: A11_ID })
    await releaseCheckIn(released.id, now)
    expect((await read(released.id))?.door?.slug).toBe('two')
  })
  test('held, no-show, cancelled, expired and ended stays have no arrival guide', async () => {
    await make('Arrival')
    const { id } = await insertStay()
    const early = now.getTime() + 5000
    expect((await read(id, false, early))?.until).toBe(early)
    expect(await read(id, true)).toBeNull()
    expect(await read(id, false, now.getTime())).toBeNull()
    expect(await read(id, false, linkUntil, CHECK_OUT)).toBeNull()
    await db.execute(sql`update stay set no_show_at=now() where id=${id}`)
    expect(await read(id)).toBeNull()
    const cancelled = await insertStay()
    await updateStay(cancelled.id, { status: 'cancelled' })
    expect(await read(cancelled.id)).toBeNull()
  })
  test('a direct guide or photo lookup cannot recover directions after early departure or erasure', async () => {
    await make('Building')
    await make('Door', A10_ID)
    for (const apartmentId of [A10_ID, null]) {
      const { id } = await insertStay({ apartmentId })
      await completeCheckIn(id, now)
      const opened = { stayId: id, held: false, linkUntil }
      await db.execute(
        sql`update stay set left_early_on=arrival_on where id=${id}`,
      )
      expect(await read(id)).toBeNull()
      for (const slug of ['building', 'door']) {
        for (const asset of [true, false]) {
          expect(
            (await loadGuestGuideAnswer(servicesAt(now), opened, slug, asset))
              .kind,
          ).toBe('not_found')
        }
      }
      await db.execute(
        sql`update stay set left_early_on=null, purged_at=now() where id=${id}`,
      )
      expect(await read(id)).toBeNull()
      expect(
        (await loadGuestGuideAnswer(servicesAt(now), opened, 'building')).kind,
      ).toBe('not_found')
    }
  })
  test('Access keeps the confirmed entrance code if the directions cannot be read', async () => {
    await make('Building')
    const { id } = await insertStay()
    const entrance = await insertPoint({
      apartmentId: null,
      kind: 'building_entrance',
      method: 'static_code',
      name: 'Entrance',
      showFrom: 'always',
      staticCode: '135790',
    })
    await completeCheckIn(id, now)
    await db.transaction(async (tx) => {
      // Simulate an unreadable guide after a schema upgrade, confined to this connection.
      await tx.execute(
        sql`create temporary table guide on commit drop as select * from public.guide`,
      )
      await tx.execute(sql`update guide set visibility='future_visibility'`)
      const { services } = testServices(now, { db: tx, cipher })
      const answer = await loadGuestAccessAnswer(services, {
        stayId: id,
        held: false,
        linkUntil,
      })
      if (answer.kind !== 'ok') throw Error('Access did not load')
      expect(answer.view.arrival).toBeUndefined()
      expect(
        answer.view.items.find((item) => item.accessPointId === entrance)?.code,
      ).toEqual({ kind: 'static', code: '135790' })
    })
  })
  test('drafts, guide order and malformed blocks fail closed without losing the guest pages', async () => {
    const { id } = await insertStay()
    expect(await read(id)).toBeNull()
    const second = await make('Other', null, 2)
    const first = await make('Main', null, 1)
    expect((await read(id))?.building?.slug).toBe('main')
    await unpublishGuide(db, first.id)
    expect((await read(id))?.building?.slug).toBe('other')
    await db.execute(
      sql`update guide_block set content='{}'::jsonb where id=${second.blockId}`,
    )
    expect(await read(id)).toBeNull()
  })
  test('editing a guide or replacing a block cannot accidentally share unit notes', async () => {
    const shared = await make('Arrival')
    const unit = await make('Unit', A10_ID)
    expect(await addBlock(db, shared.id, building)).toMatchObject({
      ok: false,
      error: { kind: 'arrival_exists' },
    })
    expect(await addBlock(db, shared.id, door('Private'))).toMatchObject({
      ok: false,
      error: { kind: 'arrival_scope' },
    })
    expect(
      await updateBlock(db, unit.id, unit.blockId, building),
    ).toMatchObject({ ok: false, error: { kind: 'arrival_scope' } })
    for (const apartmentId of [null, A11_ID]) {
      expect(
        await updateGuide(db, unit.id, { ...unit.values, apartmentId }),
      ).toMatchObject({ ok: false, error: { kind: 'invalid' } })
    }
    expect(
      await updateGuide(db, shared.id, {
        ...shared.values,
        visibility: 'after_check_in',
      }),
    ).toMatchObject({ ok: false, error: { kind: 'invalid' } })
    expect(
      await updateGuide(db, unit.id, {
        ...unit.values,
        visibility: 'before_check_in',
      }),
    ).toMatchObject({ ok: true })
    const { id } = await insertStay({ apartmentId: A10_ID })
    expect((await read(id))?.door?.body.en).toBe('Unit note')
  })
})
