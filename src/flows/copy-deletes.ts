// The deletes sent for a grant's same-name keypad copies (C3), kept in `integration_state` under
// `access.dup.<grantId>` (no migration): how many, and when the last one was sent. The reconcile model spaces them
// like a revoking code's deletes and stops at the same cap; the reconcile flow adds one per run that deleted a copy
// and drops the entries of grants whose copy is gone.
import { z } from 'zod'
import type { CopyDeletes } from '#/modules/access'
import type { AppDb } from '#/platform/db/client'
import {
  deleteStateValuesExcept,
  readStateValuesWithPrefix,
  writeStateValue,
} from '#/platform/state/integration-state'
import type { StateKey, StateKeyPrefix } from '#/platform/state/keys'

export const COPY_DELETES_PREFIX = 'access.dup.' satisfies StateKeyPrefix

const storedSchema = z.object({
  attempts: z.number().int().min(0),
  lastAt: z.iso.datetime(),
})

const keyOf = (grantId: string): StateKey => `${COPY_DELETES_PREFIX}${grantId}`

/** Every grant's copy deletes, by grant id. */
export async function readCopyDeletes(
  db: AppDb,
): Promise<ReadonlyMap<string, CopyDeletes>> {
  const stored = await readStateValuesWithPrefix(
    db,
    COPY_DELETES_PREFIX,
    storedSchema,
  )
  return new Map(
    [...stored].map(([key, value]) => [
      key.slice(COPY_DELETES_PREFIX.length),
      { attempts: value.attempts, lastAt: new Date(value.lastAt) },
    ]),
  )
}

/** One more run that deleted the grant's copies (however many copies it deleted). */
export async function addCopyDelete(
  db: AppDb,
  grantId: string,
  before: CopyDeletes | undefined,
  at: Date,
): Promise<void> {
  await writeStateValue(db, keyOf(grantId), {
    attempts: (before?.attempts ?? 0) + 1,
    lastAt: at.toISOString(),
  })
}

/** Drops the entries of every grant not in `grantIds` (its copy is gone, or the grant is). */
export function keepCopyDeletesOnly(
  db: AppDb,
  grantIds: readonly string[],
): Promise<number> {
  return deleteStateValuesExcept(db, COPY_DELETES_PREFIX, grantIds.map(keyOf))
}
