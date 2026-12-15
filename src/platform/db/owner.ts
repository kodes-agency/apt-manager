import { user } from './auth-schema'
import type { AppDb } from './client'

/** The database enforces a single owner. A replacement account has a new identity. */
export async function activeOwnerId(db: AppDb) {
  const rows = await db.select({ id: user.id }).from(user).limit(1)
  return rows.at(0)?.id ?? null
}
