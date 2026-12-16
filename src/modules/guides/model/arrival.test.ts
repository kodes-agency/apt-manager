import { describe, expect, test } from 'vitest'
import {
  arrivalRefusal,
  arrivalScopeIssue,
  arrivalType,
  featuredGuides,
  isArrivalBlock,
  summarizeBlocks,
} from './arrival'
import { parseBlockInput, readStoredBlock } from './blocks'

const text = (en: string, bg = '') => ({ en, bg })
const details = {
  address: text('Example location', 'Примерен адрес'),
  entrance: text('Gate B'),
  pin: ' 1.25, -2.00001 ',
  parkingPin: '',
  car: text('Paid parking.'),
  taxi: text(''),
  transit: text(''),
  airport: text(''),
}

describe('Arrival guide blocks', () => {
  test('normalizes map coordinates and accepts optional transport notes', () => {
    const arrival = {
      type: 'arrival',
      content: { ...details, pin: '1.25,-2.00001' },
    }
    expect(parseBlockInput({ type: 'arrival', content: details })).toEqual({
      ok: true,
      value: arrival,
    })
    expect(readStoredBlock('arrival', arrival.content)).toEqual(arrival)
    expect(
      parseBlockInput({
        type: 'arrival',
        content: { ...details, parkingPin: '90,180' },
      }).ok,
    ).toBe(true)
  })
  test.each([
    '91,10',
    '1,-181',
    '10',
    '1e2,1',
    '1,2?x=y',
    '1,2,3',
    'https://maps.example/',
    '1,2\n3',
    '0,Infinity',
  ])('rejects invalid pins %s on read and write', (pin) => {
    for (const field of ['pin', 'parkingPin']) {
      const content = { ...details, [field]: pin }
      expect(parseBlockInput({ type: 'arrival', content })).toMatchObject({
        ok: false,
        error: [{ field }],
      })
      expect(readStoredBlock('arrival', content)).toBeNull()
    }
  })
  test('requires an address, entrance and pin, and keeps arbitrary URLs out', () => {
    for (const change of [
      { address: text(' ') },
      { entrance: text('') },
      { pin: '' },
      { url: 'javascript:bad' },
      { taxi: text('a'.repeat(1201)) },
    ]) {
      expect(
        parseBlockInput({ type: 'arrival', content: { ...details, ...change } })
          .ok,
      ).toBe(false)
    }
  })
  test('a door note needs at least one translation', () => {
    expect(
      parseBlockInput({ type: 'door', content: { body: text('') } }).ok,
    ).toBe(false)
    expect(
      parseBlockInput({ type: 'door', content: { body: text('', 'Вляво') } })
        .ok,
    ).toBe(true)
  })
})

const shared = {
  id: 'building',
  slug: 'entrance',
  category: 'entrance',
  status: 'published',
  visibility: 'before_check_in',
  apartmentId: null,
} as const
const unit = {
  ...shared,
  id: 'apartment',
  slug: 'apartment',
  visibility: 'after_check_in',
  apartmentId: 'a',
} as const
const door = { type: 'door', content: { body: text('On the left') } } as const
const photo = '00000000-0000-4000-8000-000000000022'
const pin = '1.25,-2.00001'
const photoBlock = {
  type: 'photo',
  content: { mediaId: photo, caption: text('Landmark') },
}
const stepBlock = {
  type: 'steps',
  content: { steps: [{ text: text('Look up'), mediaId: photo }] },
}
const arrival = { type: 'arrival', content: { ...details, pin } } as const
const waiting = { apartmentId: null, checkInDone: false }

describe('Arrival guide selection', () => {
  test('only an explicit block in a matching entrance guide is featured', () => {
    expect(isArrivalBlock('text')).toBe(false)
    expect(arrivalType({ ...shared, category: 'building' })).toBeNull()
    expect(arrivalType({ ...shared, visibility: 'after_check_in' })).toBeNull()
    expect(arrivalType(shared)).toBe('arrival')
    expect(arrivalType(unit)).toBe('door')
    expect(arrivalRefusal(shared, [], door)).toEqual({ kind: 'arrival_scope' })
    expect(arrivalRefusal(unit, [], arrival)).toEqual({ kind: 'arrival_scope' })
    const rows = [{ id: 'old', type: 'arrival' }]
    expect(arrivalRefusal(shared, rows, arrival)).toEqual({
      kind: 'arrival_exists',
    })
    expect(arrivalRefusal(shared, rows, arrival, 'old')).toBeNull()
    expect(
      arrivalRefusal(shared, rows, {
        type: 'text',
        content: { body: text('Regular text') },
      }),
    ).toBeNull()
  })
  test('changing details cannot move the door to a different apartment or expose the shared route at a different stage', () => {
    expect(arrivalScopeIssue(unit, shared, [door])?.field).toBe('apartmentId')
    expect(
      arrivalScopeIssue(unit, { ...unit, apartmentId: 'b' }, [door])?.field,
    ).toBe('apartmentId')
    expect(
      arrivalScopeIssue(shared, { ...shared, category: 'area' }, [arrival])
        ?.field,
    ).toBe('category')
    expect(
      arrivalScopeIssue(shared, { ...shared, visibility: 'after_check_in' }, [
        arrival,
      ])?.field,
    ).toBe('visibility')
    expect(
      arrivalScopeIssue(unit, { ...unit, visibility: 'before_check_in' }, [
        door,
      ]),
    ).toBeNull()
    expect(arrivalScopeIssue(shared, unit, [{ type: 'steps' }])).toBeNull()
  })
  test('step and standalone covers respect order, scope and release without exposing the full itinerary', () => {
    const building = (block: { type: string; content: unknown }) => ({
      guide: shared,
      block: { ...block, guideId: shared.id },
    })
    const apartment = (block: { type: string; content: unknown }) => ({
      guide: unit,
      block: { ...block, guideId: unit.id },
    })
    const rows = [
      building(stepBlock),
      building(arrival),
      building(photoBlock),
      apartment(door),
      apartment(photoBlock),
    ]
    const summaries = summarizeBlocks(rows.map((row) => row.block))
    expect(summaries.get(shared.id)).toEqual({
      blocks: 3,
      photos: new Set([photo]),
      featured: true,
    })
    const onlyBuilding = {
      building: {
        slug: shared.slug,
        coverId: photo,
        address: details.address,
        pin,
        entrance: details.entrance,
        hasParking: true,
      },
      door: null,
    }
    expect(featuredGuides(rows, waiting)).toEqual(onlyBuilding)
    expect(
      featuredGuides(rows, { apartmentId: 'a', checkInDone: false }),
    ).toEqual(onlyBuilding)
    expect(
      featuredGuides(rows, { apartmentId: 'b', checkInDone: true }),
    ).toEqual(onlyBuilding)
    expect(
      featuredGuides(rows, { apartmentId: 'a', checkInDone: true }),
    ).toEqual({
      ...onlyBuilding,
      door: { slug: unit.slug, coverId: photo, body: door.content.body },
    })
    expect(
      featuredGuides(
        [
          building(photoBlock),
          building(door),
          building({ type: 'arrival', content: {} }),
        ],
        waiting,
      ),
    ).toBeNull()
    expect(
      featuredGuides(
        [
          building({
            ...arrival,
            content: { ...arrival.content, car: text('') },
          }),
        ],
        waiting,
      )?.building?.hasParking,
    ).toBe(false)
  })
})
