// Which guides a guest sees (spec 3.5 and the stages of spec 4). Pure: the flow says where the stay is.
// - Published guides only.
// - A shared guide (no apartment) shows to every stay; an apartment's guide only once the stay has that apartment
//   (a Booking.com stay waiting for its room sees the shared ones, spec 4 variations).
// - `before_check_in` shows from the first visit (stage 2); `after_check_in` once the lead guest completed check-in
//   or the owner released access (stage 4 on, so also during the stay and on the check-out day).
// A dead link (expired, revoked) never gets this far: the guest shell shows the generic page. A held link and a stay
// that is no longer booked (cancelled, no-show) see no guides; the flow decides that before asking here.
import type { GuideVisibility } from './guide'

export interface GuideRules {
  readonly status: string
  readonly apartmentId: string | null
  readonly visibility: GuideVisibility
}

export interface GuestGuideStage {
  /** The stay's apartment; null while it waits for one. */
  readonly apartmentId: string | null
  /** The lead guest completed check-in, or the owner released access. */
  readonly checkInDone: boolean
}

export function isGuideVisible(
  guide: GuideRules,
  stage: GuestGuideStage,
): boolean {
  if (guide.status !== 'published') return false
  if (guide.apartmentId !== null && guide.apartmentId !== stage.apartmentId)
    return false
  return guide.visibility === 'before_check_in' || stage.checkInDone
}
