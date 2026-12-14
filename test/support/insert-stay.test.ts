import { describe, expect, test } from 'vitest'
import { A10_ID, A11_ID, roomOfApartment } from './insert-stay'

describe('the default Beds24 room of a test stay', () => {
  test.each([
    ['A10', A10_ID, 761494],
    ['A11', A11_ID, 761495],
    ['no apartment (the virtual room)', null, 761531],
  ])('follows its apartment: %s', (_, apartmentId, room) => {
    expect(roomOfApartment(apartmentId)).toBe(room)
  })
})
