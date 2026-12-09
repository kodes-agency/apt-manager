// "Code not working?" (product spec 3.4, decision 80): the guest at the door says the code fails. The press is only
// accepted when the access page offered the button (arrival day, inside the code window, checked in, a lockbox
// exists). It writes the `code_not_working_pressed` audit row, raises the urgent `code_not_working` alert for the
// stay, and shows the lockbox code from now on (`fallback_shown_at`, one `lockbox_code_shown` row per lockbox point,
// once), so the page's next load has it. No code, name or phone goes into the alert or the audit row.
//
// One open alert per stay already dedupes a second press: it changes nothing and the guest is told the host knows
// (`already_reported`). If the owner acknowledged the alert and the guest presses again a few minutes later, the code
// is failing again: the old alert is closed and a new one raised (`reported`), so the owner is called again.
import { codeWindow, guestAccessView } from '#/modules/access'
import { loadGuestAccessData } from '#/modules/access/index.server'
import { buildAlert } from '#/modules/alerts'
import {
  raiseAlert,
  resolveAlertsByDedupeKey,
} from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import type { AlertDraft } from '#/modules/alerts'
import { recordAudit } from '#/modules/audit/index.server'
import {
  getApartmentCode,
  markFallbackShown,
} from '#/modules/stays/index.server'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { loadAccessStay } from './access-support'

/** An acknowledged alert is raised again only when the guest presses at least this long after the owner's tap. */
export const REPORT_AGAIN_AFTER_MINUTES = 5
const MS_PER_MINUTE = 60_000

export interface PressCodeNotWorkingDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
  /** The admin origin (`BETTER_AUTH_URL`), for the link at the end of the alert. */
  readonly adminOrigin: string
  /** `alerts.link_failure_urgent_hours`. */
  readonly linkFailureUrgentHours: number
}

export type PressOutcome =
  /** The owner has been alerted now; the lockbox code shows on the next load. */
  | { readonly kind: 'reported' }
  /** An alert for this stay is already open: the guest is told the host knows. The lockbox code shows. */
  | { readonly kind: 'already_reported' }
  /** The page did not offer the button (too early, too late, not checked in, no lockbox, no apartment). */
  | { readonly kind: 'not_available' }

function draftFor(
  record: StayRecord,
  apartmentCode: string,
  deps: PressCodeNotWorkingDeps,
  now: Date,
): AlertDraft | null {
  const built = buildAlert(
    {
      kind: 'code_not_working',
      stay: {
        id: record.id,
        beds24BookingId: record.beds24BookingId,
        apartmentCode,
        arrivalOn: record.arrivalOn,
        departureOn: record.departureOn,
      },
    },
    {
      now,
      adminOrigin: deps.adminOrigin,
      linkFailureUrgentHours: deps.linkFailureUrgentHours,
    },
  )
  return built.ok ? built.value : null
}

export async function pressCodeNotWorking(
  input: { readonly stayId: string },
  deps: PressCodeNotWorkingDeps,
): Promise<PressOutcome> {
  const now = deps.now()
  const loaded = await loadAccessStay(
    deps.db,
    deps.cipher,
    input.stayId,
    deps.stayTimes,
  )
  if (loaded === null) return { kind: 'not_available' }
  const { stay, record } = loaded
  const window = codeWindow(stay)
  const data = await loadGuestAccessData(deps.db, deps.cipher, stay)
  const view = guestAccessView({
    stay,
    window: window.ok ? window.value : null,
    accessPoints: data.accessPoints,
    grants: data.grants,
    now,
  })
  const apartmentCode = await getApartmentCode(deps.db, record.apartmentId)
  if (
    view.kind !== 'access' ||
    !view.canReportCodeNotWorking ||
    apartmentCode === null
  ) {
    return { kind: 'not_available' }
  }
  const draft = draftFor(record, apartmentCode, deps, now)
  if (draft === null) return { kind: 'not_available' }
  const lockboxes = data.accessPoints.filter(
    (p) =>
      p.role === 'fallback' &&
      p.active &&
      (p.apartmentId === null || p.apartmentId === stay.apartmentId),
  )
  return deps.db.transaction(async (tx) => {
    let raised = await raiseAlert(tx, draft, now)
    if (raised.kind === 'unchanged' && isReportableAgain(raised.alert, now)) {
      await resolveAlertsByDedupeKey(tx, draft.dedupeKey, now)
      raised = await raiseAlert(tx, draft, now)
    }
    const isNew = raised.kind !== 'unchanged'
    if (isNew) {
      await recordAudit(tx, {
        actor: 'guest',
        action: 'code_not_working_pressed',
        subjectType: 'stay',
        subjectId: stay.id,
        details: { apartmentCode },
      })
    }
    await showLockbox(tx, stay.id, lockboxes, now)
    return { kind: isNew ? 'reported' : 'already_reported' } as const
  })
}

/** The owner acknowledged the open alert a while ago, so a new press is a new failure. */
function isReportableAgain(alert: Alert, now: Date): boolean {
  return (
    alert.acknowledgedAt !== null &&
    now.getTime() - alert.acknowledgedAt.getTime() >=
      REPORT_AGAIN_AFTER_MINUTES * MS_PER_MINUTE
  )
}

/** `fallback_shown_at` once, with one audit row per lockbox point the guest can now see. */
async function showLockbox(
  tx: AppDb,
  stayId: string,
  lockboxes: ReadonlyArray<{ readonly id: string }>,
  now: Date,
): Promise<void> {
  if (!(await markFallbackShown(tx, stayId, now))) return
  for (const point of lockboxes) {
    await recordAudit(tx, {
      actor: 'guest',
      action: 'lockbox_code_shown',
      subjectType: 'stay',
      subjectId: stayId,
      details: { accessPointId: point.id },
    })
  }
}
