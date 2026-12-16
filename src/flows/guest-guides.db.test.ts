// The guest's guides against a real Postgres: the stages of spec 4 (before check-in guides from the first visit,
// after check-in guides once check-in is done or released), apartment guides only for that apartment, nothing for a
// held, cancelled or no-show stay, and only the blocks a guest can see.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  addBlock,
  createGuide,
  publishGuide,
} from '#/modules/guides/index.server'
import { newId } from '#/shared/ids'
import {
  A10_ID,
  A11_ID,
  CHECK_OUT,
  TIMES,
  cipher,
  completeCheckIn,
  db,
  insertStay,
  releaseCheckIn,
  resetTables,
  updateStay,
} from './access-flows.test-support'
import {
  guideStageOf,
  listGuidesForStage,
  loadGuestGuide,
  visibleGuideLinks,
} from './guest-guides'
import { loadGuestHomePage } from './load-guest-home'

const NOW = new Date('2027-01-09T10:00:00Z')
const depsAt = (now: Date) => ({ db, cipher, now: () => now, stayTimes: TIMES })
const deps = depsAt(NOW)
const linkUntil = CHECK_OUT.getTime() + 86_400_000

async function guide(
  en: string,
  over: {
    readonly visibility?: 'before_check_in' | 'after_check_in'
    readonly apartmentId?: string | null
    readonly publish?: boolean
  } = {},
): Promise<string> {
  const made = await createGuide(db, {
    title: { en, bg: '' },
    category: over.apartmentId ? 'apartment' : 'area',
    apartmentId: over.apartmentId ?? null,
    visibility: over.visibility ?? 'before_check_in',
    sortOrder: 0,
  })
  if (!made.ok) throw new Error(made.error.kind)
  await addBlock(db, made.value.id, {
    type: 'text',
    content: { body: { en: `${en} text`, bg: '' } },
  })
  if (over.publish !== false) await publishGuide(db, made.value.id, NOW)
  return made.value.id
}

// The guides the way the guest home page's server function lists them (server/guest/home-work.ts): the stay the home
// page loaded gives the stage, and the stage gives the list. An unknown stay has no home page and so no guides.
const slugs = async (stayId: string, held = false, now = NOW) => {
  const page = await loadGuestHomePage({ stayId, held }, depsAt(now))
  if (page === null) return []
  const stage = guideStageOf(page.stay, held, now)
  return (await listGuidesForStage(db, stage)).map((g) => g.slug)
}

beforeEach(async () => {
  await resetTables()
  await db.execute(sql`delete from guide`)
})
afterAll(async () => {
  await resetTables()
  await db.execute(sql`delete from guide`)
  await db.$client.end()
})

describe('listGuidesForStage', () => {
  test('before check-in: the before guides; after check-in or release: the after guides too', async () => {
    await guide('Area')
    await guide('Wifi', { visibility: 'after_check_in' })
    await guide('Draft', { publish: false })
    const guest = await insertStay()
    const released = await insertStay()

    expect(await slugs(guest.id)).toEqual(['area'])
    await completeCheckIn(guest.id, NOW)
    expect(await slugs(guest.id)).toEqual(['area', 'wifi'])
    await releaseCheckIn(released.id, NOW)
    expect(await slugs(released.id)).toEqual(['area', 'wifi'])
  })

  test("an apartment's guide shows to that apartment's stay only; a stay without one sees the shared guides", async () => {
    await guide('Area')
    await guide('A10 notes', { apartmentId: A10_ID })
    await guide('A11 notes', { apartmentId: A11_ID })
    const a10 = await insertStay({ apartmentId: A10_ID })
    const waiting = await insertStay({ apartmentId: null })

    expect(await slugs(a10.id)).toEqual(['a10-notes', 'area'])
    expect(await slugs(waiting.id)).toEqual(['area'])
  })

  test('a held link, a cancelled stay, a no-show and an unknown stay see nothing', async () => {
    await guide('Area')
    const held = await insertStay()
    const cancelled = await insertStay()
    await updateStay(cancelled.id, { status: 'cancelled' })
    const noShow = await insertStay()
    await db.execute(
      sql`update stay set no_show_at = now() where id = ${noShow.id}`,
    )

    expect(await slugs(held.id, true)).toEqual([])
    expect(await slugs(cancelled.id)).toEqual([])
    expect(await slugs(noShow.id)).toEqual([])
    expect(await slugs(newId())).toEqual([])
  })

  test('after the stay the home page lists no guides, from the moment it hides the directions', async () => {
    await guide('Area')
    const stay = await insertStay()
    const justBefore = new Date(CHECK_OUT.getTime() - 60_000)

    expect(await slugs(stay.id, false, justBefore)).toEqual(['area'])
    expect(await slugs(stay.id, false, CHECK_OUT)).toEqual([])
  })

  test('a published guide with no block a guest can see is not listed', async () => {
    await guide('Area')
    const empty = await guide('Empty')
    await db.execute(sql`delete from guide_block where guide_id = ${empty}`)
    const stay = await insertStay()
    expect(await slugs(stay.id)).toEqual(['area'])
  })
})

describe('loadGuestGuide', () => {
  test('a visible guide comes with its blocks; a video block is left out', async () => {
    const id = await guide('Area')
    await db.execute(sql`
      insert into guide_block (id, guide_id, sort_order, type, content)
      values (${newId()}, ${id}, 9, 'video', '{}'::jsonb)`)
    const stay = await insertStay()

    const shown = await loadGuestGuide(
      { stayId: stay.id, held: false, linkUntil, slug: 'area' },
      deps,
    )
    expect(shown).toMatchObject({
      slug: 'area',
      title: { en: 'Area', bg: '' },
      category: 'area',
    })
    expect(shown?.blocks.map((b) => b.block)).toEqual([
      { type: 'text', content: { body: { en: 'Area text', bg: '' } } },
    ])
  })

  test('an after-check-in guide, a draft and an unknown slug are not shown before check-in', async () => {
    await guide('Wifi', { visibility: 'after_check_in' })
    await guide('Draft', { publish: false })
    const stay = await insertStay()
    for (const slug of ['wifi', 'draft', 'nothing']) {
      expect(
        await loadGuestGuide(
          { stayId: stay.id, held: false, linkUntil, slug },
          deps,
        ),
      ).toBeNull()
    }
    await completeCheckIn(stay.id, NOW)
    expect(
      await loadGuestGuide(
        { stayId: stay.id, held: false, linkUntil, slug: 'wifi' },
        deps,
      ),
    ).not.toBeNull()
  })

  test('checkout or an earlier link deadline ends access at the exact millisecond', async () => {
    await guide('Area')
    const stay = await insertStay()
    const load = (end: number, now = NOW) =>
      loadGuestGuide(
        { stayId: stay.id, held: false, slug: 'area', linkUntil: end },
        depsAt(now),
      )
    expect((await load(linkUntil))?.until).toBe(CHECK_OUT.getTime())
    const early = NOW.getTime() + 1
    expect(await load(early)).toMatchObject({
      until: early,
      serverNow: NOW.getTime(),
    })
    expect(await load(early, new Date(early))).toBeNull()
    expect(await load(Number.NaN)).toBeNull()
  })

  test('after the stay a guide answers like an unknown one', async () => {
    await guide('Area')
    const stay = await insertStay()
    const load = (now: Date) =>
      loadGuestGuide(
        { stayId: stay.id, held: false, linkUntil, slug: 'area' },
        depsAt(now),
      )
    expect(await load(NOW)).not.toBeNull()
    expect(await load(CHECK_OUT)).toBeNull()
  })

  test('a published guide with no block a guest can see is not shown', async () => {
    const id = await guide('Empty')
    await db.execute(sql`delete from guide_block where guide_id = ${id}`)
    const stay = await insertStay()
    expect(
      await loadGuestGuide(
        { stayId: stay.id, held: false, linkUntil, slug: 'empty' },
        deps,
      ),
    ).toBeNull()
  })

  test("another apartment's guide is not shown", async () => {
    await guide('A11 notes', { apartmentId: A11_ID })
    const stay = await insertStay({ apartmentId: A10_ID })
    expect(
      await loadGuestGuide(
        { stayId: stay.id, held: false, linkUntil, slug: 'a11-notes' },
        deps,
      ),
    ).toBeNull()
  })
})

describe('visibleGuideLinks', () => {
  test('links only the guides the stay sees now', async () => {
    const area = await guide('Area')
    const wifi = await guide('Wifi', { visibility: 'after_check_in' })
    const stage = guideStageOf(
      {
        status: 'confirmed',
        noShowAt: null,
        apartmentId: A10_ID,
        checkInStatus: 'not_started',
        arrivalOn: '2027-01-10',
        departureOn: '2027-01-12',
        checkInAt: null,
        checkOutAt: CHECK_OUT,
      },
      false,
      NOW,
    )
    const links = await visibleGuideLinks(db, stage, [area, wifi, area])
    expect([...links.keys()]).toEqual([area])
    expect(await visibleGuideLinks(db, null, [area])).toEqual(new Map())
  })

  test('a guide with no block a guest can see is not linked', async () => {
    const empty = await guide('Empty')
    await db.execute(sql`delete from guide_block where guide_id = ${empty}`)
    const stage = { apartmentId: A10_ID, checkInDone: false }
    expect(await visibleGuideLinks(db, stage, [empty])).toEqual(new Map())
  })
})
