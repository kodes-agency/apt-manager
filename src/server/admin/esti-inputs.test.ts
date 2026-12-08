import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import { correctionDoneInput, setEstiIdInput } from './esti-inputs'

describe('ЕСТИ server function inputs', () => {
  test('row ids are accepted', () => {
    expect(
      correctionDoneInput.safeParse({
        stayId: newId(),
        registrationId: newId(),
      }).success,
    ).toBe(true)
    expect(
      setEstiIdInput.safeParse({ registrationId: newId(), value: 'R-1' })
        .success,
    ).toBe(true)
  })

  test.each(['x', '', "'; drop table", 'a'.repeat(64)])(
    'a junk id %j is refused',
    (junk) => {
      expect(
        correctionDoneInput.safeParse({ stayId: junk, registrationId: newId() })
          .success,
      ).toBe(false)
      expect(
        correctionDoneInput.safeParse({ stayId: newId(), registrationId: junk })
          .success,
      ).toBe(false)
      expect(
        setEstiIdInput.safeParse({ registrationId: junk, value: '' }).success,
      ).toBe(false)
    },
  )

  test('a too long id value is refused', () => {
    expect(
      setEstiIdInput.safeParse({
        registrationId: newId(),
        value: 'a'.repeat(101),
      }).success,
    ).toBe(false)
  })
})
