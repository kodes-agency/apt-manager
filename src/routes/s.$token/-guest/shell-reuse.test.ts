import { describe, expect, test } from 'vitest'
import { keptShell } from './shell-reuse'
import type { ShellMove, ShownShell } from './shell-reuse'

const SHOWN: ShownShell = {
  pathname: '/s/abc/check-in',
  searchStr: '?lang=en&step=you',
  lang: 'en',
  shell: { kind: 'ok', locale: 'en' },
}
const STEP: ShellMove = {
  cause: 'stay',
  pathname: '/s/abc/check-in',
  searchStr: '?lang=en&step=guests',
  lang: 'en',
}

describe('keptShell', () => {
  test('a move that changes only the search of the page on screen keeps its shell', () => {
    expect(keptShell(SHOWN, STEP)).toEqual({ kind: 'ok', locale: 'en' })
  })

  test('Back to the address with no step keeps it too', () => {
    expect(keptShell(SHOWN, { ...STEP, searchStr: '?lang=en' })).toEqual(
      SHOWN.shell,
    )
  })

  test('the same address again (a retry, a refresh of the page data) opens the link again', () => {
    expect(
      keptShell(SHOWN, { ...STEP, searchStr: SHOWN.searchStr }),
    ).toBeUndefined()
  })

  test('another guest page, another link or another language opens the link again', () => {
    expect(keptShell(SHOWN, { ...STEP, pathname: '/s/abc' })).toBeUndefined()
    expect(
      keptShell(SHOWN, { ...STEP, pathname: '/s/xyz/check-in' }),
    ).toBeUndefined()
    expect(keptShell(SHOWN, { ...STEP, lang: 'bg' })).toBeUndefined()
  })

  test('a first visit, a preload or nothing shown yet opens the link', () => {
    expect(keptShell(SHOWN, { ...STEP, cause: 'enter' })).toBeUndefined()
    expect(keptShell(SHOWN, { ...STEP, cause: 'preload' })).toBeUndefined()
    expect(keptShell(undefined, STEP)).toBeUndefined()
  })

  test('a link that did not open is checked again on every move', () => {
    expect(
      keptShell(
        { ...SHOWN, shell: { kind: 'unavailable', locale: 'en' } },
        STEP,
      ),
    ).toBeUndefined()
  })
})
