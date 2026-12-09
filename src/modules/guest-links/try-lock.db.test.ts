// tryLockStayLinks against a real Postgres: the 5-minute write-back must not wait on a stay whose links an owner
// action (Replace) holds; it skips that stay and gets it on the next run.
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, describe, expect, inject, test } from 'vitest'
import { waitForAdvisoryLockWaiter } from '../../../test/support/advisory-waiters'
import { lockStayLinks, tryLockStayLinks } from './repo'

const db = drizzle(inject('databaseUrl'))

afterAll(async () => {
  await db.$client.end()
})

/** Runs `probe` in a second transaction while a first one holds lockStayLinks(held). */
async function whileHeld<T>(held: string, probe: () => Promise<T>): Promise<T> {
  let release: () => void = () => undefined
  let locked: () => void = () => undefined
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve
  })
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const holder = db.transaction(async (tx) => {
    await lockStayLinks(tx, held)
    locked()
    await released
  })
  await isLocked
  try {
    return await probe()
  } finally {
    release()
    await holder
  }
}

describe('tryLockStayLinks', () => {
  test('takes a free lock', async () => {
    const got = await db.transaction((tx) => tryLockStayLinks(tx, randomUUID()))
    expect(got).toBe(true)
  })

  test('answers false at once while another transaction holds the stay', async () => {
    const stayId = randomUUID()
    const got = await whileHeld(stayId, () =>
      db.transaction((tx) => tryLockStayLinks(tx, stayId)),
    )
    expect(got).toBe(false)
  })

  test('another stay is not blocked', async () => {
    const got = await whileHeld(randomUUID(), () =>
      db.transaction((tx) => tryLockStayLinks(tx, randomUUID())),
    )
    expect(got).toBe(true)
  })

  test('is released at commit, so the next try succeeds', async () => {
    const stayId = randomUUID()
    await whileHeld(stayId, async () => undefined)
    const got = await db.transaction((tx) => tryLockStayLinks(tx, stayId))
    expect(got).toBe(true)
  })

  test('a held try-lock blocks lockStayLinks of the same stay', async () => {
    const stayId = randomUUID()
    const events: string[] = []
    let locked: () => void = () => undefined
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve
    })
    let release: () => void = () => undefined
    const mayFinish = new Promise<void>((resolve) => {
      release = resolve
    })
    const holder = db.transaction(async (tx) => {
      expect(await tryLockStayLinks(tx, stayId)).toBe(true)
      locked()
      await mayFinish
      events.push('try-lock done')
    })
    await isLocked
    const waiter = db.transaction(async (tx) => {
      await lockStayLinks(tx, stayId)
      events.push('lock taken')
    })
    // Let go only once the second transaction is seen waiting, so it cannot have got in first by luck.
    await waitForAdvisoryLockWaiter(db, 'the stay lock')
    release()
    await Promise.all([holder, waiter])
    expect(events).toEqual(['try-lock done', 'lock taken'])
  })
})
