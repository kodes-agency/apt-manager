// public/sw.js is plain JavaScript served as it is, so it cannot import src/platform/security-headers.ts. Both decide
// which pages a phone may keep, so this test reads the worker's source and checks the two agree: a page the worker
// refuses to save must not be sent as "may be saved" by the server, and the other way round.
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { HEAD_FILES } from '#/shared/app-icons'
import {
  CHECK_IN_PATH,
  SAVEABLE_PATHS,
  SAVEABLE_PREFIXES,
  cacheControlFor,
} from './security-headers'

const workerSource = readFileSync('public/sw.js', 'utf8')

/**
 * The text of `const NAME = <value>` in the worker: an array literal (over several lines when Prettier wraps it) or a
 * one-line regular expression literal.
 */
function constantOf(name: string): string {
  const match = new RegExp(`^const ${name} = (\\[[^\\]]*\\]|.+)$`, 'm').exec(
    workerSource,
  )
  if (!match?.[1]) throw new Error(`public/sw.js has no "const ${name} = ..."`)
  return match[1]
}

/** The strings in an array literal such as `['/s/']`. */
function stringsOf(name: string): string[] {
  return [...constantOf(name).matchAll(/'([^']*)'/g)].map((match) => match[1])
}

function regexpOf(name: string): RegExp {
  const literal = constantOf(name)
  const end = literal.lastIndexOf('/')
  return new RegExp(literal.slice(1, end), literal.slice(end + 1))
}

describe('public/sw.js and security-headers.ts', () => {
  test('save the same exact pages', () => {
    expect(stringsOf('SAVEABLE_PATHS')).toEqual([...SAVEABLE_PATHS])
  })

  test('save the same page prefixes', () => {
    expect(stringsOf('SAVEABLE_PREFIXES')).toEqual([...SAVEABLE_PREFIXES])
  })

  test('both leave the check-in pages out', () => {
    expect(regexpOf('CHECK_IN_PATH').source).toBe(CHECK_IN_PATH.source)
  })

  test.each(['/s/abc/check-in', '/s/abc/check-in/', '/S/ABC/Check-In'])(
    'the server marks the check-in page %s no-store, as the worker never saves it',
    (pathname) => {
      expect(regexpOf('CHECK_IN_PATH').test(pathname)).toBe(true)
      expect(cacheControlFor({ pathname, handlerType: 'router' })).toBe(
        'no-store',
      )
    },
  )

  test.each(['/s/abc', '/s/abc/access', '/s/abc/guides', '/offline-check'])(
    'the server lets the phone keep %s, as the worker does',
    (pathname) => {
      expect(cacheControlFor({ pathname, handlerType: 'router' })).toBe(
        'private, no-cache',
      )
    },
  )

  test('keep the files every page head names', () => {
    expect(stringsOf('HEAD_FILES')).toEqual([...HEAD_FILES])
  })
})
