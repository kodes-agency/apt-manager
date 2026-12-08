import { describe, expect, test } from 'vitest'
import { groupDigits, spellDigits } from './digits'

describe('groupDigits', () => {
  test.each([
    ['', []],
    ['7', ['7']],
    ['482', ['482']],
    ['4815', ['48', '15']],
    ['48291', ['482', '91']],
    ['482915', ['482', '915']],
    ['4829153', ['482', '91', '53']],
    ['48291537', ['482', '915', '37']],
    ['482915376', ['482', '915', '376']],
    ['4829153761', ['482', '915', '37', '61']],
  ] as const)('%j → %j', (code, groups) => {
    expect(groupDigits(code)).toEqual(groups)
  })

  test('never leaves a single digit alone, for any length up to 12', () => {
    for (let length = 2; length <= 12; length += 1) {
      const groups = groupDigits('1'.repeat(length))
      expect(groups.join('')).toHaveLength(length)
      expect(groups.every((group) => group.length >= 2)).toBe(true)
    }
  })

  test('ignores spaces in the input', () => {
    expect(groupDigits(' 482 915 ')).toEqual(['482', '915'])
  })
})

describe('spellDigits', () => {
  test('reads each digit on its own, with a pause between groups', () => {
    expect(spellDigits('482915')).toBe('4 8 2, 9 1 5')
    expect(spellDigits('4815')).toBe('4 8, 1 5')
  })
})
