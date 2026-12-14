// The access page's guide links against a real Postgres: an access point's guide is linked only while the guest may
// see it (published, and after check-in for an after-check-in guide).
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, expect, test } from 'vitest'
import {
  addBlock,
  createGuide,
  publishGuide,
} from '#/modules/guides/index.server'
import {
  TIMES,
  cipher,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  resetTables,
} from './access-flows.test-support'
import { loadGuestAccess } from './load-guest-access'

const NOW = new Date('2027-01-09T10:00:00Z')
const deps = { db, cipher, now: () => NOW, stayTimes: TIMES }

async function guide(
  en: string,
  visibility: 'before_check_in' | 'after_check_in',
): Promise<string> {
  const made = await createGuide(db, {
    title: { en, bg: '' },
    category: 'entrance',
    apartmentId: null,
    visibility,
    sortOrder: 0,
  })
  if (!made.ok) throw new Error(made.error.kind)
  await addBlock(db, made.value.id, {
    type: 'text',
    content: { body: { en: 'x', bg: '' } },
  })
  await publishGuide(db, made.value.id, NOW)
  return made.value.id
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

test('an access point links its guide while the guest may see it', async () => {
  const entranceGuide = await guide('Finding the gate', 'before_check_in')
  const doorGuide = await guide('Using the keypad', 'after_check_in')
  const entrance = await insertPoint({
    apartmentId: null,
    name: 'Entrance',
    kind: 'building_entrance',
    method: 'instructions',
    showFrom: 'always',
    instructions: { en: 'Ring 10', bg: 'Звънец 10' },
    sortOrder: 1,
  })
  const door = await insertPoint({ sortOrder: 10, showFrom: 'always' })
  await db.execute(
    sql`update access_point set guide_id = ${entranceGuide} where id = ${entrance}`,
  )
  await db.execute(
    sql`update access_point set guide_id = ${doorGuide} where id = ${door}`,
  )
  const stay = await insertStay()

  const before = await loadGuestAccess({ stayId: stay.id }, deps)
  const guideOf = (page: typeof before, id: string) =>
    page?.items.find((item) => item.accessPointId === id)?.guide
  expect(guideOf(before, entrance)).toEqual({
    slug: 'finding-the-gate',
    title: { en: 'Finding the gate', bg: '' },
    category: 'entrance',
  })
  expect(guideOf(before, door)).toBeNull()

  await completeCheckIn(stay.id, NOW)
  const after = await loadGuestAccess({ stayId: stay.id }, deps)
  expect(guideOf(after, door)?.slug).toBe('using-the-keypad')
})
