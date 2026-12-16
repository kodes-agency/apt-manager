// Alert queries. Every function takes the Drizzle client or a transaction first, so a flow can compose them with
// other writes. The partial unique index `alert_one_open_per_dedupe_key_uq` is the one-open-alert-per-problem guard:
// `raiseAlert` goes through `INSERT ... ON CONFLICT DO NOTHING`, so a race ends in an upgrade of the winner's row and
// never in a unique violation thrown across the module boundary.
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
} from 'drizzle-orm'
import type { AppDb } from '#/platform/db/client'
import { enumOrNull } from '#/platform/db/read-enum'
import type { SQL } from 'drizzle-orm'
import { newId } from '#/shared/ids'
import type { AlertKind, AlertSeverity, RepeatMode } from './model/alert-kinds'
import { ALERT_KINDS } from './model/alert-kinds'
import { applyDelivery, channelsToSend } from './model/delivery'
import type { ChannelOutcome, DeliveryState } from './model/delivery'
import type { OpenAlertState } from './model/repeat'
import { shouldRepeat } from './model/repeat'
import { isSubjectIdFor } from './model/validate-subject'
import { upgradeOpenAlert } from './model/upgrade-open-alert'
import type { SubjectType } from './model/alert-subject'
import type { AlertDraft } from './model/build-alert'
import { ALERT_SEVERITIES, ALERT_SUBJECT_TYPES } from './model/code-lists'
import { alert } from './schema'

/** The Drizzle client or a transaction. */
export type AlertsDb = AppDb

/** What an alert is about, as the table stores it: the type and a plain id (see `subjectKey` in build-alert.ts). */
export interface AlertSubjectRef {
  readonly type: SubjectType
  readonly id: string
}

/** A stored alert. It can be passed straight to `channelsToSend`, `applyDelivery` and `shouldRepeat`. */
export interface Alert extends DeliveryState, OpenAlertState {
  readonly id: string
  readonly kind: AlertKind
  readonly dedupeKey: string
  /** Null only for a row written by hand: the app always sets it. */
  readonly subject: AlertSubjectRef | null
  readonly title: string
  readonly body: string
  readonly createdAt: Date
  readonly updatedAt: Date
}

/** What `raiseAlert` did. After `created` or `upgraded` the flow sends with `listAlertsDueForSend`. */
export interface RaiseOutcome {
  readonly kind: 'created' | 'upgraded' | 'unchanged'
  readonly alert: Alert
}

/** Where the next page of `listOpenAlerts` starts (exclusive). */
export interface AlertCursor {
  readonly createdAt: Date
  readonly id: string
}

type AlertRow = typeof alert.$inferSelect

const MAX_RAISE_ATTEMPTS = 3
const MAX_PAGE_SIZE = 200
// One run of the 5-minute job handles at most this many alerts; the rest wait for the next run.
const DUE_BATCH_SIZE = 200
const MS_PER_MINUTE = 60_000
const FRESH_DELIVERY: DeliveryState = Object.freeze({
  telegramSentAt: null,
  emailSentAt: null,
  lastSentAt: null,
  deliveryError: null,
})

function isRepeatMode(value: number): value is RepeatMode {
  return value === 0 || value === 1 || value === 2
}

/** The error for a row that fails its checks: names the alert and the field, never the stored value. */
function unreadable(id: string, field: string): Error {
  return new Error(`Alert ${id} is unreadable: ${field}`)
}

function subjectOf(row: AlertRow): AlertSubjectRef | null {
  const { subjectType, subjectId } = row
  if (subjectType === null && subjectId === null) return null
  if (subjectType === null || subjectId === null) {
    throw unreadable(row.id, 'subject is half set')
  }
  const type = enumOrNull(ALERT_SUBJECT_TYPES, subjectType)
  if (type === null) throw unreadable(row.id, 'subject type is unknown')
  if (!isSubjectIdFor(type, subjectId)) {
    throw unreadable(row.id, 'subject id is not a plain id for its type')
  }
  return { type, id: subjectId }
}

/** Row to model. The database CHECKs already hold kind, severity and repeats; this narrows them for the types. */
function toAlert(row: AlertRow): Alert {
  const kind = enumOrNull(ALERT_KINDS, row.kind)
  if (kind === null) throw unreadable(row.id, 'kind')
  const severity = enumOrNull(ALERT_SEVERITIES, row.severity)
  if (severity === null) throw unreadable(row.id, 'severity')
  if (!isRepeatMode(row.repeats)) throw unreadable(row.id, 'repeats')
  return {
    id: row.id,
    kind,
    severity,
    repeats: row.repeats,
    dedupeKey: row.dedupeKey,
    subject: subjectOf(row),
    title: row.title,
    body: row.body,
    telegramSentAt: row.telegramSentAt,
    emailSentAt: row.emailSentAt,
    lastSentAt: row.lastSentAt,
    deliveryError: row.deliveryError,
    acknowledgedAt: row.acknowledgedAt,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function openWithKey(dedupeKey: string): SQL | undefined {
  return and(eq(alert.dedupeKey, dedupeKey), isNull(alert.resolvedAt))
}

/** The draft's text, when it differs from what the open row says. */
function changedText(
  open: Alert,
  draft: AlertDraft,
): { readonly title: string; readonly body: string } | null {
  return open.title === draft.title && open.body === draft.body
    ? null
    : { title: draft.title, body: draft.body }
}

/**
 * Upgrades the open row when the draft is worse, and keeps its text current: the title and body always follow the
 * latest draft (they are built from fixed shapes, so they hold nothing personal). A text-only change is 'unchanged':
 * it touches no delivery field, so nothing is sent again for it.
 */
async function upgradeIfWorse(
  db: AlertsDb,
  open: Alert,
  draft: AlertDraft,
  now: Date,
): Promise<RaiseOutcome> {
  const next = upgradeOpenAlert(open, draft)
  const text = changedText(open, draft)
  if (next === null && text === null) return { kind: 'unchanged', alert: open }
  const updated = (
    await db
      .update(alert)
      .set({ ...next, ...text, updatedAt: now })
      .where(eq(alert.id, open.id))
      .returning()
  ).at(0)
  if (updated === undefined) throw unreadable(open.id, 'row vanished')
  return {
    kind: next === null ? 'unchanged' : 'upgraded',
    alert: toAlert(updated),
  }
}

/** One go at raising: the new row, the upgrade of the open row, or null when the open row was resolved meanwhile. */
async function tryRaise(
  db: AlertsDb,
  draft: AlertDraft,
  now: Date,
): Promise<RaiseOutcome | null> {
  const inserted = (
    await db
      .insert(alert)
      .values({
        id: newId(),
        kind: draft.kind,
        severity: draft.severity,
        repeats: draft.repeats,
        dedupeKey: draft.dedupeKey,
        subjectType: draft.subjectType,
        subjectId: draft.subjectId,
        title: draft.title,
        body: draft.body,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: alert.dedupeKey,
        where: isNull(alert.resolvedAt),
      })
      .returning()
  ).at(0)
  if (inserted !== undefined) {
    return { kind: 'created', alert: toAlert(inserted) }
  }
  const open = (
    await db
      .select()
      .from(alert)
      .where(openWithKey(draft.dedupeKey))
      .for('update')
  ).at(0)
  if (open === undefined) return null
  return upgradeIfWorse(db, toAlert(open), draft, now)
}

/**
 * Raises the alert, or upgrades the open one with the same dedupe key in place (severity and repeat mode only ever
 * go up; the delivery state is kept, so `listAlertsDueForSend` then offers the channels not yet reached). The open
 * row's title and body follow the latest draft.
 */
export async function raiseAlert(
  db: AlertsDb,
  draft: AlertDraft,
  now: Date,
): Promise<RaiseOutcome> {
  return db.transaction(async (tx) => {
    for (let attempt = 0; attempt < MAX_RAISE_ATTEMPTS; attempt += 1) {
      const outcome = await tryRaise(tx, draft, now)
      if (outcome !== null) return outcome
    }
    throw new Error('raiseAlert: the open alert kept changing, try again')
  })
}

/** Whether an alert with this key is open (not resolved; acknowledged still counts). */
export async function hasOpenAlert(
  db: AlertsDb,
  dedupeKey: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: alert.id })
    .from(alert)
    .where(openWithKey(dedupeKey))
    .limit(1)
  return rows.length > 0
}

/** Closes the open alert with this key. Returns how many were closed (0 or 1). */
export async function resolveAlertsByDedupeKey(
  db: AlertsDb,
  dedupeKey: string,
  now: Date,
): Promise<number> {
  const closed = await db
    .update(alert)
    .set({ resolvedAt: now, updatedAt: now })
    .where(openWithKey(dedupeKey))
    .returning({ id: alert.id })
  return closed.length
}

/**
 * Closes every open alert of these kinds whose dedupe key is not in `stillReportedKeys`: the check found the
 * problem gone. Returns how many were closed. Kinds not listed are never touched.
 */
export async function resolveAlertsOfKindsExcept(
  db: AlertsDb,
  kinds: readonly AlertKind[],
  stillReportedKeys: readonly string[],
  now: Date,
): Promise<number> {
  if (kinds.length === 0) return 0
  const closed = await db
    .update(alert)
    .set({ resolvedAt: now, updatedAt: now })
    .where(
      and(
        inArray(alert.kind, [...kinds]),
        isNull(alert.resolvedAt),
        stillReportedKeys.length === 0
          ? undefined
          : notInArray(alert.dedupeKey, [...stillReportedKeys]),
      ),
    )
    .returning({ id: alert.id })
  return closed.length
}

/**
 * Closes the open alerts with these ids whose kind is one of `kinds` (the owner's "Resolve", the departure of a
 * stay). Returns the alerts it closed; an id that is unknown, resolved or of another kind is left as it is.
 */
export async function resolveOpenAlerts(
  db: AlertsDb,
  target: {
    readonly ids: readonly string[]
    readonly kinds: readonly AlertKind[]
  },
  now: Date,
): Promise<readonly Alert[]> {
  if (target.ids.length === 0 || target.kinds.length === 0) return []
  const closed = await db
    .update(alert)
    .set({ resolvedAt: now, updatedAt: now })
    .where(
      and(
        inArray(alert.id, [...target.ids]),
        inArray(alert.kind, [...target.kinds]),
        isNull(alert.resolvedAt),
      ),
    )
    .returning()
  return closed.map(toAlert)
}

/** The owner's "acknowledge". Keeps the first time on a second tap. Null when the alert is unknown or resolved. */
export async function acknowledgeAlert(
  db: AlertsDb,
  id: string,
  now: Date,
): Promise<Alert | null> {
  const updated = (
    await db
      .update(alert)
      .set({
        acknowledgedAt: sql`coalesce(${alert.acknowledgedAt}, ${now.toISOString()}::timestamptz)`,
        updatedAt: now,
      })
      .where(and(eq(alert.id, id), isNull(alert.resolvedAt)))
      .returning()
  ).at(0)
  return updated === undefined ? null : toAlert(updated)
}

/**
 * Saves the outcome of a send attempt through `applyDelivery`, on the row as it is now (locked), so two attempts
 * never overwrite each other. Null when the alert is unknown. A resolved alert is still updated.
 */
export async function recordDelivery(
  db: AlertsDb,
  id: string,
  outcomes: readonly ChannelOutcome[],
  now: Date,
): Promise<Alert | null> {
  return db.transaction(async (tx) => {
    const row = (
      await tx.select().from(alert).where(eq(alert.id, id)).for('update')
    ).at(0)
    if (row === undefined) return null
    const next = applyDelivery(toAlert(row), outcomes, now)
    const updated = (
      await tx
        .update(alert)
        .set({
          telegramSentAt: next.telegramSentAt,
          emailSentAt: next.emailSentAt,
          lastSentAt: next.lastSentAt,
          deliveryError: next.deliveryError,
          updatedAt: now,
        })
        .where(eq(alert.id, id))
        .returning()
    ).at(0)
    return updated === undefined ? null : toAlert(updated)
  })
}

/** SQL for "this severity still has a channel to reach", derived from `channelsToSend` so the two cannot drift. */
function severityHasChannelToReach(severity: AlertSeverity): SQL | undefined {
  const missing = channelsToSend(severity, FRESH_DELIVERY).map((channel) =>
    channel === 'telegram'
      ? isNull(alert.telegramSentAt)
      : isNull(alert.emailSentAt),
  )
  return missing.length === 0
    ? undefined
    : and(eq(alert.severity, severity), or(...missing))
}

/**
 * Open alerts that still have a channel to reach (new, upgraded, or a channel that failed earlier), oldest first.
 * The flow sends on `channelsToSend(alert.severity, alert)` and saves the result with `recordDelivery`.
 */
export async function listAlertsDueForSend(
  db: AlertsDb,
): Promise<readonly Alert[]> {
  const rows = await db
    .select()
    .from(alert)
    .where(
      and(
        isNull(alert.resolvedAt),
        or(...ALERT_SEVERITIES.map(severityHasChannelToReach)),
      ),
    )
    .orderBy(asc(alert.createdAt), asc(alert.id))
    .limit(DUE_BATCH_SIZE)
  return rows.map(toAlert)
}

/**
 * Open alerts to send again on Telegram now: the SQL narrows to urgent, repeating, already-sent rows whose last send
 * is old enough, and `shouldRepeat` has the final say (acknowledged mode 1 stops, mode 2 does not).
 */
export async function listAlertsDueForRepeat(
  db: AlertsDb,
  now: Date,
  repeatMinutes: number,
): Promise<readonly Alert[]> {
  if (!Number.isInteger(repeatMinutes) || repeatMinutes <= 0) {
    throw new Error(
      'Repeat interval must be a whole number of minutes above zero',
    )
  }
  const lastSentBefore = new Date(now.getTime() - repeatMinutes * MS_PER_MINUTE)
  const rows = await db
    .select()
    .from(alert)
    .where(
      and(
        isNull(alert.resolvedAt),
        eq(alert.severity, 'urgent'),
        sql`${alert.repeats} > 0`,
        isNotNull(alert.lastSentAt),
        lte(alert.lastSentAt, lastSentBefore),
      ),
    )
    .orderBy(asc(alert.lastSentAt), asc(alert.id))
    .limit(DUE_BATCH_SIZE)
  return rows
    .map(toAlert)
    .filter((open) => shouldRepeat(open, now, repeatMinutes))
}

/** The cursor for the page after this one, or undefined when the page is empty. */
export function nextAlertCursor(
  page: readonly Alert[],
): AlertCursor | undefined {
  const last = page.at(-1)
  return last === undefined
    ? undefined
    : { createdAt: last.createdAt, id: last.id }
}

/** Open alerts, newest first, a bounded page (at most 200). `before` is exclusive: pass `nextAlertCursor(page)`. */
export async function listOpenAlerts(
  db: AlertsDb,
  options: { readonly limit: number; readonly before?: AlertCursor },
): Promise<readonly Alert[]> {
  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new Error('listOpenAlerts: limit must be a positive integer')
  }
  const { before } = options
  const rows = await db
    .select()
    .from(alert)
    .where(
      and(
        isNull(alert.resolvedAt),
        before === undefined
          ? undefined
          : or(
              lt(alert.createdAt, before.createdAt),
              and(
                eq(alert.createdAt, before.createdAt),
                lt(alert.id, before.id),
              ),
            ),
      ),
    )
    .orderBy(desc(alert.createdAt), desc(alert.id))
    .limit(Math.min(options.limit, MAX_PAGE_SIZE))
  return rows.map(toAlert)
}

/** The owner inbox sorts by urgency before paging. Count and page share a
 * snapshot so resolving the last item on a page returns the last nonempty one. */
export function listOpenAlertPage(db: AlertsDb, requested: number) {
  if (!Number.isSafeInteger(requested) || requested < 1)
    throw Error('Invalid alert page')
  return db.transaction(
    async (tx) => {
      const total = await countOpenAlerts(tx)
      const pages = Math.max(1, Math.ceil(total / MAX_PAGE_SIZE))
      const page = Math.min(requested, pages)
      const rows = await tx
        .select()
        .from(alert)
        .where(isNull(alert.resolvedAt))
        .orderBy(
          desc(sql`${alert.severity} = 'urgent'`),
          desc(alert.createdAt),
          desc(alert.id),
        )
        .limit(MAX_PAGE_SIZE)
        .offset((page - 1) * MAX_PAGE_SIZE)
      return { total, page, pages, alerts: rows.map(toAlert) }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}

/** The open alerts about one subject (a stay's page lists them), urgent first, then newest. */
export async function listOpenAlertsForSubject(
  db: AlertsDb,
  subject: AlertSubjectRef,
): Promise<readonly Alert[]> {
  const rows = await db
    .select()
    .from(alert)
    .where(
      and(
        isNull(alert.resolvedAt),
        eq(alert.subjectType, subject.type),
        eq(alert.subjectId, subject.id),
      ),
    )
    .orderBy(
      desc(sql`${alert.severity} = 'urgent'`),
      desc(alert.createdAt),
      desc(alert.id),
    )
  return rows.map(toAlert)
}

/** The app badge mirrors the open inbox, even when only urgent alerts notify. */
export async function countOpenAlerts(db: AlertsDb): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(alert)
    .where(isNull(alert.resolvedAt))
  return rows.at(0)?.total ?? 0
}

/** Unpaginated open identities for change detection. No message, subject, or guest data. */
export async function openAlertSignals(db: AlertsDb) {
  const rows = await db
    .select({
      id: alert.id,
      kind: alert.kind,
      severity: alert.severity,
    })
    .from(alert)
    .where(isNull(alert.resolvedAt))
  return rows.map(({ id, kind, severity }) => {
    const level = enumOrNull(ALERT_SEVERITIES, severity)
    if (!level) throw unreadable(id, 'severity')
    return { id, kind, severity: level }
  })
}

/** How many open alerts are urgent: the number in the admin header. */
export async function countOpenUrgentAlerts(db: AlertsDb): Promise<number> {
  const row = (
    await db
      .select({ total: count() })
      .from(alert)
      .where(and(isNull(alert.resolvedAt), eq(alert.severity, 'urgent')))
  ).at(0)
  return row?.total ?? 0
}

/** Alerts resolved at or after `since`, newest resolution first, a bounded list (at most 200). */
export async function listResolvedAlertsSince(
  db: AlertsDb,
  since: Date,
  limit = MAX_PAGE_SIZE,
): Promise<readonly Alert[]> {
  const rows = await db
    .select()
    .from(alert)
    .where(and(isNotNull(alert.resolvedAt), gte(alert.resolvedAt, since)))
    .orderBy(desc(alert.resolvedAt), desc(alert.id))
    .limit(Math.min(Math.max(1, limit), MAX_PAGE_SIZE))
  return rows.map(toAlert)
}

export async function findAlert(
  db: AlertsDb,
  id: string,
): Promise<Alert | null> {
  const row = (await db.select().from(alert).where(eq(alert.id, id))).at(0)
  return row === undefined ? null : toAlert(row)
}

/** How many open alerts no channel ever reached after a failure: the admin banner (`needsDeliveryBanner`). */
export async function countUndeliveredAlerts(db: AlertsDb): Promise<number> {
  const row = (
    await db
      .select({ total: count() })
      .from(alert)
      .where(
        and(
          isNull(alert.resolvedAt),
          isNotNull(alert.deliveryError),
          isNull(alert.telegramSentAt),
          isNull(alert.emailSentAt),
        ),
      )
  ).at(0)
  return row?.total ?? 0
}

/** Deletes alerts resolved before `cutoff` (retention 90 days, docs/data-model.md). Returns how many. */
export async function purgeResolvedAlertsBefore(
  db: AlertsDb,
  cutoff: Date,
): Promise<number> {
  const deleted = await db
    .delete(alert)
    .where(lt(alert.resolvedAt, cutoff))
    .returning({ id: alert.id })
  return deleted.length
}
