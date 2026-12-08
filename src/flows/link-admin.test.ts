import { describe, expect, test } from 'vitest'
import { readyMessages } from './link-admin'

describe('readyMessages', () => {
  test('both languages carry the link once, nothing else variable', () => {
    const url = 'https://stay.example.com/s/abc'
    const messages = readyMessages(url)
    expect(messages.en.split(url)).toHaveLength(2)
    expect(messages.bg.split(url)).toHaveLength(2)
    expect(messages.bg).toMatch(/[А-Яа-я]/)
  })
})
