// Title and body of each alert kind, built only from a typed subject, so nothing personal can be in them. English
// only: the owner reads them; guest messages are written elsewhere. One entry per kind: a new kind without a text is
// a compile error.
import { stayShortId } from '#/shared/ids'
import type { AlertKind } from './alert-kinds'
import type {
  AlertSubject,
  BookingIgnoredReason,
  StayRef,
  SyncFailureReason,
} from './alert-subject'

export interface AlertText {
  readonly title: string
  readonly body: string
}

type SubjectOf<TKind extends AlertKind> = Extract<AlertSubject, { kind: TKind }>
type TextTable = {
  readonly [TKind in AlertKind]: (subject: SubjectOf<TKind>) => AlertText
}

function stayLine(stay: StayRef): string {
  const apartment = stay.apartmentCode ?? 'no apartment'
  return `Stay ${stayShortId(stay.beds24BookingId)} (${apartment}), ${stay.arrivalOn} to ${stay.departureOn}.`
}

function stayText(stay: StayRef, title: string, action: string): AlertText {
  return {
    title: `${title}: ${stayShortId(stay.beds24BookingId)}`,
    body: `${stayLine(stay)} ${action}`,
  }
}

const IGNORED_REASON_TEXT: Readonly<
  Record<BookingIgnoredReason, (roomId: number | null) => string>
> = {
  unknown_room: (roomId) =>
    `It is for room ${roomId ?? 'unknown'}, which is not an apartment here. Add the room or move the booking.`,
  other_property: () =>
    'It belongs to another Beds24 property. Check the property setting if it should be here.',
  owner_block: () =>
    'It turned into an owner block. Its stay keeps its guest link and door code: check the stay.',
  future_time: () =>
    'It has a change dated in the future, so it was not applied. Check the time zone of Beds24 changes.',
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

const NEAR_STAY_CHANGE_WORDS: Readonly<
  Record<SubjectOf<'near_stay_changed'>['change'], string>
> = {
  cancelled: 'cancelled',
  dates_changed: 'dates changed',
  room_moved: 'moved to another room',
}

/** The cause of a failing Beds24 call in plain words (`unauthorized` has its own text). */
const SYNC_REASON_WORDS: Readonly<Record<SyncFailureReason, string>> = {
  unauthorized: 'Beds24 refuses the token',
  rate_limited: 'Beds24 is limiting the calls (credits used up for now)',
  network: 'Beds24 cannot be reached',
  invalid_response: 'Beds24 sent an answer that could not be read',
  rejected: 'Beds24 refused the request',
  unknown: 'an unexpected Beds24 error',
  apply_conflict: 'a booking could not be saved (it changed at the same time)',
  unreadable_booking: 'a booking Beds24 sent could not be read',
}

function syncFailingText({
  source,
  reason,
}: SubjectOf<'sync_failing'>): AlertText {
  if (source === 'switchbot') {
    return {
      title: 'SwitchBot token refused',
      body: "SwitchBot refuses the token and secret, so door codes cannot be made, changed or checked. Renew the token: copy a new token and secret from the SwitchBot app's developer options, set SWITCHBOT_TOKEN and SWITCHBOT_SECRET in Railway and redeploy. SwitchBot answers the same way once the day's calls are used up; that clears after midnight UTC (the log says switchbot_quota_exhausted).",
    }
  }
  if (source === 'data_key') {
    return {
      title: 'Guest names cannot be read',
      body: 'Some stays have a guest name that cannot be decrypted, so they show no name. DATA_KEY_V1 may be wrong (a restored database, or a changed key): compare it with the copy in the password manager. The log line stay_lead_name_unreadable names the stays.',
    }
  }
  if (reason === 'unauthorized') {
    return {
      title: `Beds24 token refused: ${source}`,
      body: 'Beds24 refuses the refresh token, so no bookings come in and no guest links or door-code messages go out. Renew the token: make a new invite code in Beds24, turn it into a refresh token, set BEDS24_REFRESH_TOKEN in Railway and redeploy.',
    }
  }
  const cause =
    reason === undefined ? '' : ` Cause: ${SYNC_REASON_WORDS[reason]}.`
  return {
    title: `Beds24 sync failing: ${source}`,
    body: `The Beds24 ${source} keeps failing. Bookings may be out of date.${cause} The server log (beds24_pull_failed) says why, and names any booking that could not be read.`,
  }
}

function doorCodesPausedText({
  staysArrivingSoon,
  codesToRemove,
  firstArrivalOn,
}: SubjectOf<'door_codes_paused'>): AlertText {
  const arriving =
    staysArrivingSoon === 0
      ? ''
      : ` ${plural(staysArrivingSoon, 'stay')} ${staysArrivingSoon === 1 ? 'arrives' : 'arrive'} within a day${
          firstArrivalOn === null ? '' : ` (first on ${firstArrivalOn})`
        } and no new door code is made for ${staysArrivingSoon === 1 ? 'it' : 'them'}.`
  const removing =
    codesToRemove === 0
      ? ''
      : ` ${plural(codesToRemove, 'door code')} that should be removed still ${codesToRemove === 1 ? 'opens' : 'open'} the door.`
  return {
    title: 'Door codes are paused',
    body: `Door codes are paused, so nothing is made or removed on the keypads.${arriving}${removing} Resume door codes in Settings (or set DOOR_CODES=on in Railway), or acknowledge if the pause is meant.`,
  }
}

const TEXTS: TextTable = {
  link_not_written: ({ stay }) =>
    stayText(
      stay,
      'Check guest link delivery',
      'Three attempts could not confirm delivery. Check the booking chat and send the link by hand only if it is missing.',
    ),
  link_not_opened: ({ stay }) =>
    stayText(
      stay,
      'Guest link not opened',
      'The guest has not opened it yet. Message them.',
    ),
  checkin_missing: ({ stay }) =>
    stayText(
      stay,
      'Check-in not complete',
      'Arrival is close. Remind the guest.',
    ),
  checkin_missing_arrival_day: ({ stay }) =>
    stayText(
      stay,
      'Check-in missing on arrival day',
      'Check-in time is near and check-in is not complete. Contact the guest.',
    ),
  code_unconfirmed: ({ stay }) =>
    stayText(
      stay,
      'Door code not confirmed',
      'The keypad does not show the code yet. Check it before arrival.',
    ),
  code_failed: ({ stay }) =>
    stayText(
      stay,
      'Door code failed',
      'The code could not be created. The guest sees the lockbox code.',
    ),
  code_not_working: ({ stay }) =>
    stayText(
      stay,
      'Guest says the code does not work',
      'The guest pressed "Code not working?". Help them now, then acknowledge.',
    ),
  code_changed: ({ stay }) =>
    stayText(
      stay,
      'Door code changed',
      'The guest had seen the old code. Send the new one.',
    ),
  held_code: ({ stay, overlapsAnotherStay }) =>
    stayText(
      stay,
      'Door code held',
      overlapsAnotherStay
        ? 'The code stays active but overlaps another stay. Decide now.'
        : 'The stay changed after the code was shown. Decide whether to revoke it.',
    ),
  revoke_unverified: ({ stay, overlapsAnotherStay }) =>
    stayText(
      stay,
      'Code still on keypad',
      overlapsAnotherStay
        ? 'It overlaps another stay. Delete it in the SwitchBot app now.'
        : 'Delete it in the SwitchBot app.',
    ),
  near_stay_changed: ({ stay, change }) =>
    stayText(
      stay,
      'Near stay changed',
      `The stay was ${NEAR_STAY_CHANGE_WORDS[change]} after its code was shown. Decide what happens to the code.`,
    ),
  stay_unassigned: ({ stay }) =>
    stayText(
      stay,
      'Stay without an apartment',
      'It sits in the virtual room. Place it in an apartment.',
    ),
  problem_report: ({ stay, category }) =>
    stayText(
      stay,
      'New problem report',
      `Category: ${category}. Open it in the admin.`,
    ),
  device_offline: ({ device, apartmentCode }) => ({
    title: `SwitchBot ${device} offline: ${apartmentCode}`,
    body: `The ${device} of ${apartmentCode} does not answer. Door codes cannot be created or checked.`,
  }),
  battery_low: ({ device, apartmentCode }) => ({
    title: `Low battery: ${apartmentCode} ${device}`,
    body: `The ${device} battery of ${apartmentCode} is low and a guest arrives soon. Replace it.`,
  }),
  keypad_nearly_full: ({ deviceId, codeCount, codeLimit }) => ({
    title: `Keypad nearly full: ${deviceId}`,
    body: `${codeCount} of ${codeLimit} codes are on keypad ${deviceId}. Delete old codes.`,
  }),
  switchbot_calls_high: ({ callsToday, dailyLimit, day }) => ({
    title: 'SwitchBot calls above half the limit',
    body: `${callsToday} of ${dailyLimit} calls used on ${day}.`,
  }),
  sync_failing: syncFailingText,
  job_stale: ({ job, minutesSinceSuccess }) => ({
    title: `Job not running: ${job}`,
    body: `Job ${job} has not succeeded for ${plural(minutesSinceSuccess, 'minute')}.`,
  }),
  esti_reminder: ({ stay, guestsNotSubmitted, guestsMissing }) => {
    if (guestsMissing && guestsNotSubmitted === 0)
      return stayText(
        stay,
        'ЕСТИ needs guest details',
        'Guest details are missing in the app. Until they’re confirmed, there’s no row to export for those guests. Review this stay on the ЕСТИ page.',
      )
    return stayText(
      stay,
      'ЕСТИ not submitted',
      `${plural(guestsNotSubmitted, 'guest')} not in a submitted batch.${
        guestsMissing ? ' Other guest details are missing from the stay.' : ''
      } Review the ЕСТИ page.`,
    )
  },
  lockbox_code_change: ({ stay }) =>
    stayText(
      stay,
      'Change the lockbox code',
      'The guest saw the lockbox code. Change it and update the setting.',
    ),
  unknown_room: ({ roomId }) => ({
    title: 'Booking in an unknown room',
    body: `A booking arrived for room ${roomId}, which is not an apartment here. It was ignored.`,
  }),
  times_not_set: () => ({
    title: 'Check-in or check-out time not set',
    body: 'No door codes can be planned until both times are set in Settings.',
  }),
  window_invalid: ({ stay }) =>
    stayText(
      stay,
      'Door code times invalid',
      'A time override ends before it starts, so no code can be planned. Fix the times for this stay.',
    ),
  pin_unavailable: ({ stay }) =>
    stayText(
      stay,
      'No PIN for the door code',
      'A new PIN could not be made (PIN length setting or a full keypad). Check the keypad.',
    ),
  link_missing: ({ stay }) =>
    stayText(
      stay,
      'Guest link missing',
      'The guest has no link and arrives soon. Likely causes: the link cut-over date (links.cutover_on) is not a valid date, or writing the link to Beds24 is failing. Fix the cause, then send the link by hand from the stay page.',
    ),
  no_access_point: ({ stay }) =>
    stayText(
      stay,
      'No way in set up',
      'The apartment has no active access point (keypad, lockbox or instructions), so the guest would see no way in. Add one in Settings before arrival.',
    ),
  door_codes_paused: doorCodesPausedText,
  device_missing: ({ deviceId }) => ({
    title: `Keypad device missing: ${deviceId}`,
    body: `SwitchBot device ${deviceId} has door codes but is not in the device list, or is listed without its list of codes (an unreadable reply). Check that the keypad is still bound to the hub and shows in the SwitchBot app. If it does, this clears by itself on the next good read.`,
  }),
  code_chat_failed: ({ stay }) =>
    stayText(
      stay,
      'Code not sent in the chat',
      'The door code could not be sent in the booking chat. Send it to the guest by hand.',
    ),
  booking_ignored: ({ bookingId, roomId, reason }) => ({
    title: `Booking ignored: ${bookingId}`,
    body: IGNORED_REASON_TEXT[reason](roomId),
  }),
}

function render<TKind extends AlertKind>(
  kind: TKind,
  subject: SubjectOf<TKind>,
): AlertText {
  return TEXTS[kind](subject)
}

/** Title and body for a subject, without the admin link (the builder adds it). */
export function alertText(subject: AlertSubject): AlertText {
  return render(subject.kind, subject)
}
