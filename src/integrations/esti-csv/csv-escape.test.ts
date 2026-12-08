import { describe, expect, test } from 'vitest'
import { escapeField, joinRecord } from './csv-escape'

describe('escapeField', () => {
  test.each([
    ['plain', 'plain'],
    ['', ''],
    ['Иван Петров', 'Иван Петров'],
    ['a;b', '"a;b"'],
    ['say "hi"', '"say ""hi"""'],
    ['line\nbreak', '"line\nbreak"'],
    ['line\r\nbreak', '"line\r\nbreak"'],
    ['cr\rhere', '"cr\rhere"'],
    ['"', '""""'],
    [';', '";"'],
    ['😀 ok', '😀 ok'],
    ["O'Brien", "O'Brien"],
  ])('escapes %j as %j', (input, expected) => {
    expect(escapeField(input)).toBe(expected)
  })
})

describe('joinRecord', () => {
  test('joins with semicolons and keeps empty fields', () => {
    expect(joinRecord(['a', '', 'b;c'])).toBe('a;;"b;c"')
  })
})
