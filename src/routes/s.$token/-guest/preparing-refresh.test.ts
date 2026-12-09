import { describe, expect, test } from 'vitest'
import { accessSignature, waitsForCode } from './preparing-refresh'

type Item = Parameters<typeof waitsForCode>[0]['items'][number]
const item = (code: Item['code'], isFallback = false): Item => ({
  accessPointId: isFallback ? 'ap-lockbox' : 'ap-door',
  name: 'Door',
  label: null,
  isFallback,
  instructions: null,
  code,
  codeChanged: false,
  guide: null,
})

describe('waitsForCode', () => {
  test('a checked-in guest whose door code is being prepared waits for it', () => {
    expect(
      waitsForCode({ isCheckedIn: true, items: [item({ kind: 'preparing' })] }),
    ).toBe(true)
  })

  test('not before check-in, and not once the code shows', () => {
    expect(
      waitsForCode({
        isCheckedIn: false,
        items: [item({ kind: 'preparing' })],
      }),
    ).toBe(false)
    expect(
      waitsForCode({
        isCheckedIn: true,
        items: [item({ kind: 'pin', pin: '480215' })],
      }),
    ).toBe(false)
  })
})

describe('accessSignature', () => {
  test('changes when a code arrives or the lockbox shows, never carries a code', () => {
    const waiting = { fallback: null, items: [item({ kind: 'preparing' })] }
    const withCode = {
      fallback: null,
      items: [item({ kind: 'pin', pin: '480215' })],
    }
    const withLockbox = {
      fallback: 'code_not_confirmed' as const,
      items: [
        item({ kind: 'preparing' }),
        item({ kind: 'static', code: '7319' }, true),
      ],
    }
    expect(accessSignature(withCode)).not.toBe(accessSignature(waiting))
    expect(accessSignature(withLockbox)).not.toBe(accessSignature(waiting))
    expect(accessSignature(withCode)).not.toContain('480215')
    expect(accessSignature(withLockbox)).not.toContain('7319')
  })
})
