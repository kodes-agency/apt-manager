import { describe, expect, test } from 'vitest'
import {
  STALE_AFTER_MS,
  dropStaleDatabases,
  staleDatabaseNames,
} from './test-database'

const NOW = Date.UTC(2027, 0, 10, 12)
const created = (msAgo: number, pid = 4242) =>
  `apt_manager_test_${pid}_${NOW - msAgo}`

describe('staleDatabaseNames', () => {
  test('lists a database older than the age and keeps a younger one', () => {
    const old = created(STALE_AFTER_MS + 1)
    const recent = created(STALE_AFTER_MS - 1)

    expect(staleDatabaseNames([old, recent], NOW, STALE_AFTER_MS)).toEqual([
      old,
    ])
  })

  test('a database created just now is never stale', () => {
    expect(staleDatabaseNames([created(0)], NOW, STALE_AFTER_MS)).toEqual([])
  })

  test('a name that does not follow the pattern is never listed', () => {
    const names = [
      'postgres',
      'apt_manager',
      'apt_manager_test_1',
      'apt_manager_test_x_1',
      'apt_manager_test_1_2_3',
    ]

    expect(staleDatabaseNames(names, NOW, STALE_AFTER_MS)).toEqual([])
  })
})

describe('dropStaleDatabases', () => {
  test('a drop that fails is reported with its reason and the others are still dropped', async () => {
    const dropped: string[] = []
    const reported: string[] = []
    const drop = (name: string): Promise<void> => {
      if (name === 'b') return Promise.reject(new Error('must be owner'))
      dropped.push(name)
      return Promise.resolve()
    }

    await dropStaleDatabases(['a', 'b', 'c'], drop, (line) => {
      reported.push(line)
    })

    expect(dropped).toEqual(['a', 'c'])
    expect(reported).toHaveLength(1)
    expect(reported[0]).toContain('b')
    expect(reported[0]).toContain('must be owner')
  })
})
