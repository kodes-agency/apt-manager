import { describe, expect, test } from 'vitest'
import { guestLayoutHead } from './layout-head'

const ROBOTS = [{ name: 'robots', content: 'noindex, nofollow' }]

describe('guestLayoutHead', () => {
  test('a Bulgarian page preloads the Cyrillic text and title fonts', () => {
    const head = guestLayoutHead({ kind: 'ok', locale: 'bg' })
    expect(head.meta).toEqual(ROBOTS)
    expect(head.links.map((link) => link.href)).toEqual([
      expect.stringContaining('manrope-cyrillic-wght-normal'),
      expect.stringContaining('cormorant-garamond-cyrillic-wght-normal'),
    ])
    for (const link of head.links)
      expect(link).toMatchObject({
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      })
  })

  test('an English page preloads nothing more', () => {
    expect(guestLayoutHead({ kind: 'ok', locale: 'en' })).toEqual({
      meta: ROBOTS,
      links: [],
    })
  })

  test('with no shell (opening the link failed on the server) the page still asks not to be indexed', () => {
    expect(guestLayoutHead(undefined)).toEqual({ meta: ROBOTS, links: [] })
  })
})
