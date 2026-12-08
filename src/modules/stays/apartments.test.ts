import { describe, expect, test } from 'vitest'
import { parseApartmentEsti } from './apartments'

const base = { floor: '3', estiAvgNightPrice: '120' }

describe('parseApartmentEsti place uin', () => {
  test.each(['СФ-3РФ-1Ц9-А0', 'СФ-3РШ-1Ц9-А0', 'PL4411', 'a-b', 'X'])(
    'accepts %j',
    (estiPlaceUin) => {
      expect(parseApartmentEsti({ ...base, estiPlaceUin })).toMatchObject({
        ok: true,
        value: { estiPlaceUin },
      })
    },
  )

  test('empty clears it', () => {
    expect(parseApartmentEsti({ ...base, estiPlaceUin: '' })).toMatchObject({
      ok: true,
      value: { estiPlaceUin: null },
    })
  })

  test.each([
    '=1+2',
    '-A1',
    '+A1',
    '@A1',
    '＝A1',
    'A 1',
    'A_1',
    'x'.repeat(41),
  ])('refuses %j', (estiPlaceUin) => {
    expect(parseApartmentEsti({ ...base, estiPlaceUin }).ok).toBe(false)
  })
})
