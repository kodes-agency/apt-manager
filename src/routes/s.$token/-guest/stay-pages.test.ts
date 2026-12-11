import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { MAX_STAY_PAGES, stayPagesToSave } from './stay-pages'
import type { StayPagesInput } from './stay-pages'

const TOKEN = 'tok_en-123'

const checkedIn: StayPagesInput = {
  token: TOKEN,
  checkInDone: true,
  stage: 'during_stay',
  canReportProblem: true,
  guideSlugs: ['wi-fi', 'getting-here'],
}

describe('stayPagesToSave', () => {
  test('after check-in: the home, access and report pages, then every guide the stay sees', () => {
    expect(stayPagesToSave(checkedIn)).toEqual([
      `/s/${TOKEN}`,
      `/s/${TOKEN}/access`,
      `/s/${TOKEN}/report`,
      `/s/${TOKEN}/guides/wi-fi`,
      `/s/${TOKEN}/guides/getting-here`,
    ])
  })

  test('before check-in nothing more is saved: each page keeps saving only itself', () => {
    expect(stayPagesToSave({ ...checkedIn, checkInDone: false })).toEqual([])
  })

  test('once the stay is over nothing more is saved; the existing forget rules take the copies away', () => {
    expect(stayPagesToSave({ ...checkedIn, stage: 'after_stay' })).toEqual([])
  })

  test.each(['before_arrival', 'arrival_day', 'during_stay'] as const)(
    'a checked-in stay is saved on the %s stage',
    (stage) => {
      expect(stayPagesToSave({ ...checkedIn, stage })).toHaveLength(5)
    },
  )

  test('the report page only while the stay may report a problem', () => {
    expect(
      stayPagesToSave({ ...checkedIn, canReportProblem: false }),
    ).not.toContain(`/s/${TOKEN}/report`)
  })

  test('with no guides open, the home and access pages still are', () => {
    expect(
      stayPagesToSave({
        ...checkedIn,
        canReportProblem: false,
        guideSlugs: [],
      }),
    ).toEqual([`/s/${TOKEN}`, `/s/${TOKEN}/access`])
  })

  test('a guide listed twice is saved once', () => {
    expect(
      stayPagesToSave({ ...checkedIn, guideSlugs: ['wi-fi', 'wi-fi'] }),
    ).toEqual([
      `/s/${TOKEN}`,
      `/s/${TOKEN}/access`,
      `/s/${TOKEN}/report`,
      `/s/${TOKEN}/guides/wi-fi`,
    ])
  })

  test('a slug that is not a guide address is left out rather than sent to the phone', () => {
    expect(
      stayPagesToSave({
        ...checkedIn,
        guideSlugs: ['../check-in', 'Wi-Fi', 'ok-one'],
      }).filter((page) => page.includes('/guides/')),
    ).toEqual([`/s/${TOKEN}/guides/ok-one`])
  })

  test(`at most ${MAX_STAY_PAGES} pages, the door code page always among them`, () => {
    const many = Array.from({ length: 80 }, (_, index) => `guide-${index}`)
    const pages = stayPagesToSave({ ...checkedIn, guideSlugs: many })
    expect(pages).toHaveLength(MAX_STAY_PAGES)
    expect(pages.slice(0, 3)).toEqual([
      `/s/${TOKEN}`,
      `/s/${TOKEN}/access`,
      `/s/${TOKEN}/report`,
    ])
  })

  test('a token that is not a link token gives no list', () => {
    expect(stayPagesToSave({ ...checkedIn, token: 'a/b' })).toEqual([])
  })
})

// public/sw.js is plain JavaScript served as it is, so it cannot import this rule; it checks each list on its own.
// These read the worker's source, as src/platform/service-worker-lists.test.ts does, so the two cannot drift apart.
describe('public/sw.js and the stay list', () => {
  const workerSource = readFileSync('public/sw.js', 'utf8')
  // `const NAME = value`, the value on the same line or, when Prettier wraps a long one, on the next.
  const constantOf = (name: string): string => {
    const match = new RegExp(`^const ${name} =\\s+(.+)$`, 'm').exec(
      workerSource,
    )
    if (!match?.[1])
      throw new Error(`public/sw.js has no "const ${name} = ..."`)
    return match[1]
  }
  const literal = constantOf('STAY_PAGE_PATH')
  const stayPagePath = new RegExp(literal.slice(1, literal.lastIndexOf('/')))

  test('take the same number of pages for one stay', () => {
    expect(Number(constantOf('MAX_STAY_PAGES'))).toBe(MAX_STAY_PAGES)
  })

  test('the worker accepts every page a stay list names', () => {
    const pages = stayPagesToSave({
      ...checkedIn,
      token: 'Abc_123-xyz',
      guideSlugs: ['wi-fi', 'getting-here', 'x1'],
    })
    expect(pages).toHaveLength(6)
    for (const page of pages) expect(stayPagePath.test(page)).toBe(true)
  })

  test.each([
    '/s/abc/check-in',
    '/s/abc/guides/wi-fi/more',
    '/s/abc/guides/Wi-Fi',
    '/s/abc/guides/../check-in',
    '/s/abc/other',
    '/s/abc/',
    '/s/abc/access?lang=bg',
    '/admin',
    '/offline-check',
  ])('the worker refuses %s in a stay list', (page) => {
    expect(stayPagePath.test(page)).toBe(false)
  })
})
