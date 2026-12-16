// The guest guide page's work against a real Postgres: an address that is not a guide, or a guide the stay may not
// see, is "not found", and a published guide for the stay opens.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  cipher,
  db,
  insertStay,
  resetTables,
} from '#/flows/access-flows.test-support'
import { putStayTimes, testServices } from '#/flows/scheduled/jobs.test-support'
import {
  addBlock,
  createGuide,
  publishGuide,
} from '#/modules/guides/index.server'
import { loadGuestGuideAnswer } from './guides-work'

const NOW = new Date('2027-01-09T10:00:00Z')

beforeEach(async () => {
  await resetTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const services = () => testServices(NOW, { db, cipher }).services

/** A guide for every stay before check-in; returns its address. */
async function areaGuide(publish: boolean): Promise<string> {
  const made = await createGuide(db, {
    title: { en: 'Parking', bg: 'Паркиране' },
    category: 'area',
    apartmentId: null,
    visibility: 'before_check_in',
    sortOrder: 0,
  })
  if (!made.ok) throw new Error(made.error.kind)
  await addBlock(db, made.value.id, {
    type: 'text',
    content: { body: { en: 'Behind the building.', bg: 'Зад сградата.' } },
  })
  if (publish) await publishGuide(db, made.value.id, NOW)
  return made.value.slug
}

describe('loadGuestGuideAnswer', () => {
  test('a published guide the stay may see opens', async () => {
    const slug = await areaGuide(true)
    const stay = await insertStay()

    const answer = await loadGuestGuideAnswer(
      services(),
      { stayId: stay.id, held: false, linkUntil: NOW.getTime() + 60_000 },
      slug,
    )

    expect(answer).toMatchObject({
      kind: 'ok',
      guide: { slug, until: NOW.getTime() + 60_000 },
    })
  })

  test('an address that is not a guide address is not found', async () => {
    const stay = await insertStay()

    const answer = await loadGuestGuideAnswer(
      services(),
      { stayId: stay.id, held: false, linkUntil: NOW.getTime() + 60_000 },
      '../Parking',
    )

    expect(answer).toEqual({ kind: 'not_found' })
  })

  test('a draft is not found', async () => {
    const slug = await areaGuide(false)
    const stay = await insertStay()

    const answer = await loadGuestGuideAnswer(
      services(),
      { stayId: stay.id, held: false, linkUntil: NOW.getTime() + 60_000 },
      slug,
    )

    expect(answer).toEqual({ kind: 'not_found' })
  })
})
