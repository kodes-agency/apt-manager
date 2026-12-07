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
})
