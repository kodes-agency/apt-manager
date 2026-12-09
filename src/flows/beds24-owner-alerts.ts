// The owner facts of the Beds24 sync (webhook and pull) turned into alerts, raised only, never resolved here:
// - a stay in the virtual room → `stay_unassigned` at once (urgent). The reconciler owns that kind and keeps or
//   resolves it on its next run, so this only raises it early (no other reconcile kind is touched).
// - a cancellation, date change or room move of a near stay whose way in was shown → nothing here: apply-booking
//   raises `near_stay_changed` inside the apply's transaction (review WR-1), so a failed raise is retried with it.
// - an ignored booking (unknown room, another property, a stay turned owner block) → nothing here but a log line:
//   `booking_ignored` is derived from the recorded Beds24 events on every alert-check run (ignored-booking-alerts.ts,
//   review wave 4 B4), so it survives a failed pull or a lost webhook answer. The old one-shot `unknown_room` alert
//   is no longer raised: one booking would otherwise have two alerts.
import { SOURCE_KINDS } from '#/modules/alerts'
import { raiseAlertsFrom } from './raise-alerts'
import type { AccessFact, RaiseAlertsDeps } from './raise-alerts'
import type { OwnerFact } from './pull-bookings'
import { logInfo } from '#/platform/log'

export async function raiseBeds24OwnerAlerts(
  facts: readonly OwnerFact[],
  deps: RaiseAlertsDeps,
): Promise<void> {
  const unassigned = facts.flatMap((f): AccessFact[] =>
    f.fact === 'waiting_for_apartment'
      ? [{ kind: 'stay_unassigned', stayId: f.stayId }]
      : [],
  )
  facts
    .filter((f) => f.fact !== 'waiting_for_apartment')
    .forEach((f) =>
      logInfo('beds24_booking_ignored', {
        bookingId: f.bookingId,
        reason: f.fact,
      }),
    )
  if (unassigned.length > 0) {
    await raiseAlertsFrom('reconcile_access', unassigned, deps, {
      uncheckedKinds: SOURCE_KINDS.reconcile_access,
    })
  }
}
