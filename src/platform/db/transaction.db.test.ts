// P0.4 check 2: a transaction writing two tables commits both rows, and a failure leaves neither.
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  inject,
  test,
} from 'vitest'
import { account, user } from './auth-schema'

const db = drizzle(inject('databaseUrl'))
let created: string[] = []

function rowsFor(id: string) {
  return {
    user: { id, name: 'Transaction test', email: `${id}@example.test` },
    account: {
      id: `${id}-account`,
      accountId: id,
      providerId: 'credential',
      userId: id,
    },
  }
}

async function countRows(id: string) {
  const users = await db.select().from(user).where(eq(user.id, id))
  const accounts = await db.select().from(account).where(eq(account.userId, id))
  return { users: users.length, accounts: accounts.length }
}

const FOREIGN_KEY_VIOLATION = '23503'

// auth_user holds one row at most (the owner): start empty, and each test removes its own rows (registered before
// the transaction, so a rollback that fails is still cleaned up).
beforeAll(async () => {
  await db.delete(user)
})

afterEach(async () => {
  if (created.length > 0) await db.delete(user).where(inArray(user.id, created))
  created = []
})

afterAll(async () => {
  await db.$client.end()
})

describe('Postgres transactions through Drizzle', () => {
  test('commit both rows', async () => {
    const id = randomUUID()
    created = [...created, id]
    const rows = rowsFor(id)
    await db.transaction(async (tx) => {
      await tx.insert(user).values(rows.user)
      await tx.insert(account).values(rows.account)
    })
    expect(await countRows(id)).toEqual({ users: 1, accounts: 1 })
  })

  test('leave neither row when the code fails after both writes', async () => {
    const id = randomUUID()
    created = [...created, id]
    const rows = rowsFor(id)
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(user).values(rows.user)
        await tx.insert(account).values(rows.account)
        throw new Error('forced failure')
      }),
    ).rejects.toThrow('forced failure')
    expect(await countRows(id)).toEqual({ users: 0, accounts: 0 })
  })

  test('leave neither row when the second write is refused by the database', async () => {
    const id = randomUUID()
    created = [...created, id]
    const rows = rowsFor(id)
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(user).values(rows.user)
        await tx
          .insert(account)
          .values({ ...rows.account, userId: 'no-such-user' })
      }),
    ).rejects.toMatchObject({ cause: { code: FOREIGN_KEY_VIOLATION } })
    expect(await countRows(id)).toEqual({ users: 0, accounts: 0 })
  })
})
