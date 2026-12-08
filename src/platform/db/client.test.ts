import { afterEach, describe, expect, test, vi } from 'vitest'
import { createPool } from './client'

describe('createPool', () => {
  afterEach(() => vi.restoreAllMocks())

  test('a dropped idle connection is logged instead of ending the process', async () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    const pool = createPool('postgres://localhost/unused')

    expect(() =>
      pool.emit('error', new Error('Connection terminated unexpectedly')),
    ).not.toThrow()

    expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toMatchObject({
      level: 'error',
      event: 'db_idle_connection_lost',
      message: 'Connection terminated unexpectedly',
    })
    await pool.end()
  })

  test('the pool is bounded: at most 10 connections, and a wait for one ends after 10 s (review B3)', async () => {
    const pool = createPool('postgres://localhost/unused')
    expect(pool.options).toMatchObject({
      max: 10,
      connectionTimeoutMillis: 10_000,
    })
    await pool.end()
  })

  test('every statement, every client wait and every idle transaction has a time limit (review L7-04)', async () => {
    const pool = createPool('postgres://localhost/unused')
    expect(pool.options).toMatchObject({
      statement_timeout: 30_000,
      query_timeout: 45_000,
      idle_in_transaction_session_timeout: 60_000,
      application_name: 'apt-manager',
      keepAlive: true,
    })
    await pool.end()
  })

  test('idle connections do not keep the process alive after SIGTERM', async () => {
    // Without this, a stopped server lingered for pg's 10 s idle timeout, longer when a job ran meanwhile.
    const pool = createPool('postgres://localhost/unused')
    expect(pool.options).toMatchObject({ allowExitOnIdle: true })
    await pool.end()
  })
})
