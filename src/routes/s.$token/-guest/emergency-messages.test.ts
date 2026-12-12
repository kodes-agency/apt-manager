import { expect, test } from 'vitest'
import { catalogueProblems } from '#/ui'
import { EMERGENCY_NUMBER, emergencyMessages } from './emergency-messages'

test('the emergency catalogue has every key in both languages', () => {
  expect(catalogueProblems(emergencyMessages)).toEqual([])
})

test('the call button names the number it dials, in both languages', () => {
  expect(emergencyMessages.en.emergencyCall).toContain(EMERGENCY_NUMBER)
  expect(emergencyMessages.bg.emergencyCall).toContain(EMERGENCY_NUMBER)
})
