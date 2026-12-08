// Compares the stay before and after a Beds24 snapshot and lists what changed, in a fixed order (status, dates,
// room, guests, no-show, lead name) so flows and tests see the same sequence every time.
import type { StayChange, StayFacts } from './stay-facts'

function statusChange(before: StayFacts, after: StayFacts): StayChange | null {
  const from = before.status
  const to = after.status
  if (from === to) return null
  if (to === 'cancelled') {
    return from === 'cancelled' ? null : { type: 'cancelled', from }
  }
  if (from === 'cancelled') return { type: 'reinstated', to }
  return to === 'confirmed' ? { type: 'confirmed' } : { type: 'unconfirmed' }
}

function datesChange(before: StayFacts, after: StayFacts): StayChange | null {
  if (
    before.arrivalOn === after.arrivalOn &&
    before.departureOn === after.departureOn
  ) {
    return null
  }
  return {
    type: 'dates_changed',
    from: { arrivalOn: before.arrivalOn, departureOn: before.departureOn },
    to: { arrivalOn: after.arrivalOn, departureOn: after.departureOn },
    timesOverrideDropped: before.timesOverridden && !after.timesOverridden,
  }
}

function guestsChange(before: StayFacts, after: StayFacts): StayChange | null {
  if (
    before.numAdult === after.numAdult &&
    before.numChild === after.numChild
  ) {
    return null
  }
  return {
    type: 'guests_count_changed',
    from: { numAdult: before.numAdult, numChild: before.numChild },
    to: { numAdult: after.numAdult, numChild: after.numChild },
  }
}

/** Follows the stored mark, not the sub-status: an owner mark that Beds24 repeats or clears is no change. */
function noShowChange(before: StayFacts, after: StayFacts): StayChange | null {
  const was = before.noShowAt !== null
  const is = after.noShowAt !== null
  if (was === is) return null
  return { type: is ? 'no_show_marked' : 'no_show_cleared' }
}

/** Every change from `before` to `after`; empty when the snapshot changed nothing the app cares about. */
export function diffStay(
  before: StayFacts,
  after: StayFacts,
): ReadonlyArray<StayChange> {
  const room: StayChange | null =
    before.apartmentId === after.apartmentId
      ? null
      : { type: 'room_moved', from: before.apartmentId, to: after.apartmentId }
  const lead: StayChange | null =
    before.leadName === after.leadName ? null : { type: 'lead_name_changed' }
  return [
    statusChange(before, after),
    datesChange(before, after),
    room,
    guestsChange(before, after),
    noShowChange(before, after),
    lead,
  ].filter((change): change is StayChange => change !== null)
}
