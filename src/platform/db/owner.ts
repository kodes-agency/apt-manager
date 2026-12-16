import { user } from './auth-schema'
import type { AppDb } from './client'

/** The database enforces a single owner. A replacement account has a new identity. */
export async function activeOwnerId(db: AppDb, lock = false) {
  const identity = db.select({ id: user.id }).from(user).limit(1)
  const rows = await (lock ? identity.for('share') : identity)
  return rows.at(0)?.id ?? null
}
