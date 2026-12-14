// Turns a typed subject into the alert to store: severity, repeat mode, dedupe key and text. Pure; the caller
// supplies the admin link and does the saving and sending.
import type { Result } from '#/shared/result'
import { err, ok } from '#/shared/result'
import { adminUrlOf } from './admin-link'
import { ALERT_CATALOGUE } from './alert-kinds'
import type {
  AlertKind,
  AlertSeverity,
  KindDefaults,
  RepeatMode,
} from './alert-kinds'
import type { AlertSubject, StayRef, SubjectType } from './alert-subject'
import { alertText } from './alert-text'
import { linkFailureIsUrgent } from './due-times'
import {
  invalidAdminOriginReason,
  invalidSubjectReason,
} from './validate-subject'

/** What severity depends on besides the subject: the clock and the owner's settings. */
export interface ClassifyContext {
  readonly now: Date
  /** `alerts.link_failure_urgent_hours`. */
  readonly linkFailureUrgentHours: number
}

export interface AlertContext extends ClassifyContext {
  /** The admin's origin (from `BETTER_AUTH_URL`): the alert's admin link is built from it (see admin-link.ts). */
  readonly adminOrigin: string
}

export interface AlertDraft {
  readonly kind: AlertKind
  readonly severity: AlertSeverity
  readonly repeats: RepeatMode
  /** One open alert per subject and kind: the partial unique index on this key enforces it. */
  readonly dedupeKey: string
  readonly subjectType: SubjectType
  readonly subjectId: string
  readonly title: string
  /** Ends with the admin link, so a repeat needs nothing but the stored row. */
  readonly body: string
}

export interface AlertBuildError {
  /** Names the field, never its value. */
  readonly reason: string
}

interface SubjectKey {
  readonly type: SubjectType
  readonly id: string
}

const URGENT_WAY_OUT: KindDefaults = { severity: 'urgent', repeats: 2 }
const URGENT: KindDefaults = { severity: 'urgent', repeats: 0 }

/**
 * Severity and repeat mode: the catalogue default, changed by the situation where the docs say so. Alerts alone
 * decides this; the modules that find the problems report facts only.
 */
export function classifyAlert(
  subject: AlertSubject,
  context: ClassifyContext,
): KindDefaults {
  switch (subject.kind) {
    case 'link_not_written':
      return linkFailureIsUrgent(
        subject.stay.arrivalOn,
        subject.checkInAt,
        context.now,
        context.linkFailureUrgentHours,
      )
        ? URGENT
        : ALERT_CATALOGUE.link_not_written
    case 'code_changed':
      return subject.withinProtectionWindow
        ? URGENT
        : ALERT_CATALOGUE.code_changed
    case 'held_code':
      return subject.overlapsAnotherStay
        ? URGENT_WAY_OUT
        : ALERT_CATALOGUE.held_code
    case 'revoke_unverified':
      return subject.overlapsAnotherStay
        ? URGENT_WAY_OUT
        : ALERT_CATALOGUE.revoke_unverified
    default:
      return ALERT_CATALOGUE[subject.kind]
  }
}

/**
 * A refused Beds24 credential is its own alert (`:unauthorized`): an alert already open for another cause keeps its
 * text, so without its own key the "renew the token" words would never reach the owner.
 */
function syncFailingId(
  subject: Extract<AlertSubject, { kind: 'sync_failing' }>,
): string {
  switch (subject.source) {
    case 'switchbot':
      return 'switchbot:credentials'
    case 'data_key':
      return 'data_key:lead_names'
    default:
      return subject.reason === 'unauthorized'
        ? `beds24:${subject.source}:unauthorized`
        : `beds24:${subject.source}`
  }
}

/** What the alert row points at. Together with the kind it forms the dedupe key. */
export function subjectKey(subject: AlertSubject): SubjectKey {
  switch (subject.kind) {
    case 'problem_report':
      return { type: 'problem_report', id: subject.reportId }
    case 'device_offline':
    case 'battery_low':
      return {
        type: 'apartment',
        id: `${subject.apartmentCode}:${subject.device}`,
      }
    case 'keypad_nearly_full':
    case 'device_missing':
      return { type: 'integration', id: `switchbot:device:${subject.deviceId}` }
    case 'times_not_set':
      return { type: 'integration', id: 'settings:stay_times' }
    case 'door_codes_paused':
      return { type: 'integration', id: 'automation:door_codes' }
    case 'switchbot_calls_high':
      return { type: 'integration', id: `switchbot:${subject.day}` }
    case 'sync_failing':
      return { type: 'integration', id: syncFailingId(subject) }
    case 'job_stale':
      return { type: 'job', id: subject.job }
    case 'unknown_room':
      return { type: 'room', id: String(subject.roomId) }
    case 'booking_ignored':
      return { type: 'booking', id: String(subject.bookingId) }
    default:
      return { type: 'stay', id: subject.stay.id }
  }
}

/**
 * The dedupe key of an alert about this subject. A second kind of change to a near stay (dates after a room move) is
 * a different problem, so the change is part of its key; severity flags never are.
 */
export function dedupeKeyOf(subject: AlertSubject): string {
  const base = `${subject.kind}:${subjectKey(subject).id}`
  return subject.kind === 'near_stay_changed'
    ? `${base}:${subject.change}`
    : base
}

/** Kinds whose dedupe key is the kind plus the stay id alone. */
export type StayKeyedKind = Exclude<
  Extract<AlertSubject, { readonly stay: StayRef }>['kind'],
  'near_stay_changed'
>

/** The dedupe key `dedupeKeyOf` gives an alert of this kind about this stay, from the stay id alone. */
export function stayAlertKey(kind: StayKeyedKind, stayId: string): string {
  return `${kind}:${stayId}`
}

/** The dedupe key of the alert about one problem report (its subject is the report, not the stay). */
export function problemReportAlertKey(reportId: string): string {
  return `problem_report:${reportId}`
}

/**
 * Builds the alert for a subject, or says which field was refused (see validate-subject.ts). The admin link is
 * built here from the subject; a caller cannot supply one.
 */
export function buildAlert(
  subject: AlertSubject,
  context: AlertContext,
): Result<AlertDraft, AlertBuildError> {
  const reason =
    invalidAdminOriginReason(context.adminOrigin) ??
    invalidSubjectReason(subject)
  if (reason !== null) return err({ reason })
  const { title, body } = alertText(subject)
  const key = subjectKey(subject)
  return ok({
    kind: subject.kind,
    ...classifyAlert(subject, context),
    dedupeKey: dedupeKeyOf(subject),
    subjectType: key.type,
    subjectId: key.id,
    title,
    body: `${body}\n${adminUrlOf(subject, context.adminOrigin)}`,
  })
}
