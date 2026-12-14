import { describe, expect, test } from 'vitest'
import { chooseBase } from './check-migrations.mjs'
import type { BaseRepo } from './check-migrations.mjs'

const HEAD = 'a'.repeat(40)
const PARENT = 'b'.repeat(40)
const GREEN = 'c'.repeat(40)
const BEFORE = 'd'.repeat(40)
const FORK_POINT = 'e'.repeat(40)
const MASTER_BASE = 'f'.repeat(40)

/** A repository described by facts: which commits it has, which are ancestors of HEAD, and the merge bases. */
function fakeRepo(facts: {
  commits?: string[]
  ancestors?: string[]
  mergeBases?: Record<string, string>
}): BaseRepo {
  const commits = new Set([HEAD, PARENT, ...(facts.commits ?? [])])
  const ancestors = new Set([HEAD, PARENT, ...(facts.ancestors ?? [])])
  return {
    resolve: (ref) => ref,
    available: (sha) => commits.has(sha),
    isAncestorOfHead: (sha) => ancestors.has(sha),
    mergeBaseWithHead: (ref) => facts.mergeBases?.[ref] ?? null,
    head: () => HEAD,
    parentOfHead: () => PARENT,
  }
}

const push = (env: Record<string, string>) => ({
  GITHUB_EVENT_NAME: 'push',
  ...env,
})

describe('chooseBase', () => {
  test('on a push, uses the head of the last green run when it is an ancestor of HEAD', () => {
    const repo = fakeRepo({ commits: [GREEN, BEFORE], ancestors: [GREEN] })

    const base = chooseBase(
      push({ LAST_GREEN_SHA: GREEN, BEFORE_SHA: BEFORE }),
      [],
      repo,
    )

    expect(base.sha).toBe(GREEN)
  })

  test('on a push, uses the merge base with the last green head when a force-push left it off the history', () => {
    const repo = fakeRepo({
      commits: [GREEN, BEFORE],
      mergeBases: { [GREEN]: FORK_POINT },
    })

    const base = chooseBase(
      push({ LAST_GREEN_SHA: GREEN, BEFORE_SHA: BEFORE }),
      [],
      repo,
    )

    expect(base.sha).toBe(FORK_POINT)
  })

  test.each([
    ['not given', ''],
    ['empty jq answer', 'null'],
    ['zero', '0'.repeat(40)],
  ])(
    'on a push with no green run (%s), falls back to the previous tip',
    (_, green) => {
      const repo = fakeRepo({ commits: [BEFORE] })

      const base = chooseBase(
        push({ LAST_GREEN_SHA: green, BEFORE_SHA: BEFORE }),
        [],
        repo,
      )

      expect(base.sha).toBe(BEFORE)
    },
  )

  test('on a push, falls back to the previous tip when the last green head cannot be fetched', () => {
    const repo = fakeRepo({ commits: [BEFORE] })

    const base = chooseBase(
      push({ LAST_GREEN_SHA: GREEN, BEFORE_SHA: BEFORE }),
      [],
      repo,
    )

    expect(base.sha).toBe(BEFORE)
  })

  test('on a push with neither, uses the merge base with origin/master when it is not HEAD', () => {
    const repo = fakeRepo({ mergeBases: { 'origin/master': MASTER_BASE } })

    expect(chooseBase(push({}), [], repo).sha).toBe(MASTER_BASE)
  })

  test('on a push to master itself with neither, checks the last commit only', () => {
    const repo = fakeRepo({ mergeBases: { 'origin/master': HEAD } })

    expect(chooseBase(push({}), [], repo).sha).toBe(PARENT)
  })

  test('on a pull request, ignores the last green run and uses the merge base with the target branch', () => {
    const repo = fakeRepo({
      commits: [GREEN],
      ancestors: [GREEN],
      mergeBases: { 'origin/master': MASTER_BASE },
    })

    const base = chooseBase(
      {
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_BASE_REF: 'master',
        LAST_GREEN_SHA: GREEN,
      },
      [],
      repo,
    )

    expect(base.sha).toBe(MASTER_BASE)
  })

  test('--base wins over everything', () => {
    const repo = fakeRepo({ commits: [GREEN], ancestors: [GREEN] })

    const base = chooseBase(
      push({ LAST_GREEN_SHA: GREEN }),
      ['--base', 'v1'],
      repo,
    )

    expect(base.sha).toBe('v1')
  })

  test('says why it chose the base, so the CI log shows it', () => {
    const repo = fakeRepo({ commits: [GREEN], ancestors: [GREEN] })

    expect(chooseBase(push({ LAST_GREEN_SHA: GREEN }), [], repo).why).toMatch(
      /last successful CI run/,
    )
  })
})
