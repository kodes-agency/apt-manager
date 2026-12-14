import { afterEach, describe, expect, test, vi } from 'vitest'
import type { AppServices } from '#/flows/services'
import { checkHealth } from './health-work'

type Db = AppServices['db']

const dbThat = (execute: () => Promise<unknown>): Db =>
  ({ execute }) as unknown as Db

describe('checkHealth', () => {
  afterEach(() => vi.restoreAllMocks())

  test('answers ok when the configuration is valid and the database answers', async () => {
    const answer = await checkHealth(() => ({
      db: dbThat(async () => ({ rows: [] })),
    }))
    expect(answer).toEqual({ status: 200, body: 'ok' })
  })

  test('a refused configuration is its own answer, never a database outage, and leaks no value', async () => {
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    const answer = await checkHealth(() => {
      throw new Error('Invalid environment: BETTER_AUTH_URL: invalid')
    })
    expect(answer).toEqual({ status: 503, body: 'config invalid' })
    expect(String(stderr.mock.calls[0]?.[0])).toContain(
      '"event":"healthz_config_invalid"',
    )
  })

  test('an unreachable database is reported as such', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const answer = await checkHealth(() => ({
      db: dbThat(async () => {
        throw new Error('connect ECONNREFUSED')
      }),
    }))
    expect(answer).toEqual({ status: 503, body: 'database unreachable' })
  })
})
