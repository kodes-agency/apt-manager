// Closing event alerts (final admin review ADM-1). Most alerts are owned by a check that resolves them once the cause
// is gone (`SOURCE_KINDS` in raise-alerts.ts). Event kinds (a guest pressed "Code not working?", a code changed near
// arrival, a problem report, …) are never reported again, so nothing would ever close them. Two ways out:
// - the owner's "Resolve" on the alerts page or the stay page, audited as `alert_resolved` (the kind only);
// - the stay's departure: its event alerts are resolved by the 5-minute alert checks once the departure day is past,
//   except "change the lockbox code", which is raised only then and waits for the owner, and except an alert no
//   channel has delivered yet (review WR-2: a change that moved the departure into the past would otherwise be closed
//   before the owner ever heard of it); it closes on the first clean-up after its delivery.
// An alert a check owns cannot be resolved by hand: it "clears by itself when fixed", and resolving it would only
// raise it again on the next run.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { ALERT_KINDS } from '#/modules/alerts'
import { resolveOpenAlerts } from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import type { AlertKind } from '#/modules/alerts'
import { recordAudit } from '#/modules/audit/index.server'
import type { AppDb } from '#/platform/db/client'
import { isRowId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { sofiaDateOf } from '#/shared/sofia-time'
import { SOURCE_KINDS } from './raise-alerts'

const OWNED: ReadonlySet<AlertKind> = new Set(
  Object.values(SOURCE_KINDS).flat(),
)

/** The kinds no check resolves: the owner may resolve them, and a stay's departure does. */
export const OWNER_RESOLVABLE_KINDS: readonly AlertKind[] = ALERT_KINDS.filter(
  (kind) => !OWNED.has(kind),
)

/** Event kinds the departure does not close: raised after departure, they wait for the owner (owner question 11). */
const KEPT_AFTER_DEPARTURE: ReadonlySet<AlertKind> = new Set([
  'lockbox_code_change',
])
const CLOSED_BY_DEPARTURE: readonly AlertKind[] = OWNER_RESOLVABLE_KINDS.filter(
  (kind) => !KEPT_AFTER_DEPARTURE.has(kind),
)

export function isOwnerResolvable(kind: AlertKind): boolean {
  return OWNER_RESOLVABLE_KINDS.includes(kind)
}

/** `not_found`: unknown or already resolved. `source_owned`: a check owns this kind; it clears by itself. */
export type ResolveAlertError = 'not_found' | 'source_owned'

export async function resolveAlertByOwner(
  db: AppDb,
  input: { readonly alertId: string; readonly now: Date },
): Promise<Result<Alert, ResolveAlertError>> {
  const { alertId, now } = input
  if (!isRowId(alertId)) return err('not_found')
  return db.transaction(async (tx) => {
    const closed = (
      await resolveOpenAlerts(
        tx,
        { ids: [alertId], kinds: OWNER_RESOLVABLE_KINDS },
        now,
      )
    ).at(0)
    if (closed === undefined) {
      const open = await tx.execute(
        sql`select 1 from alert where id = ${alertId} and resolved_at is null`,
      )
      return err(open.rows.length > 0 ? 'source_owned' : 'not_found')
    }
    await recordAudit(tx, {
      actor: 'owner',
      action: 'alert_resolved',
      subjectType: 'alert',
      subjectId: alertId,
      details: { kind: closed.kind },
    })
    return ok(closed)
  })
}

const idRow = z.object({ id: z.string() })

/**
 * Resolves the open event alerts of every stay whose departure day (Sofia) is before today, once a channel (Telegram
 * or email) has delivered them. Alerts a check owns are left to that check, and `lockbox_code_change` to the owner. Returns how many it closed. Not audited: nobody acted,
 * the stay ended.
 */
export async function resolveDepartedStayEventAlerts(
  db: AppDb,
  now: Date,
): Promise<number> {
  const today = sofiaDateOf(now)
  // Only alerts whose subject is the stay. A `problem_report` alert has the report as its subject, so it stays open
  // after departure on purpose: a problem may need the owner once the guest has left (decision 50: the owner marks it
  // resolved).
  const found = await db.execute(sql`
    select al.id from alert al join stay s on s.id = al.subject_id
    where al.subject_type = 'stay' and al.resolved_at is null and s.departure_on < ${today}::date
      and (al.telegram_sent_at is not null or al.email_sent_at is not null)
      and al.kind in (${sql.join(
        CLOSED_BY_DEPARTURE.map((kind) => sql`${kind}`),
        sql`, `,
      )})`)
  const ids = found.rows.map((raw) => idRow.parse(raw).id)
  const closed = await resolveOpenAlerts(
    db,
    { ids, kinds: CLOSED_BY_DEPARTURE },
    now,
  )
  return closed.length
}
