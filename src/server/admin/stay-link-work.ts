// The owner's link actions on a stay: resend the current link and replace it with a new one. Each answers an
// ActionResult with the ready chat messages; stay-actions.ts wraps each one in a POST admin server function.
//
// Resend and Replace run under the stay's link lock, so they get the short-budget Beds24 writer (`linkWriter`, one try,
// 5 s), never the long-retry `bookingSource`. Without Beds24 they still work in the shadow week (nothing is written
// before `links.cutover_on`); after the cut-over they are refused as not connected.
import { readJobSettings } from '#/flows/flow-settings'
import type { JobSettings } from '#/flows/flow-settings'
import type { BookingWriter } from '#/flows/link-support'
import { replaceLink, resendLink } from '#/flows/link-admin'
import type {
  LinkAdminDeps,
  ReplaceLinkError,
  ResendError,
} from '#/flows/link-admin'
import { FREQUENT_RUN } from '#/flows/scheduled/cadence'
import type { AppServices } from '#/flows/services'
import { getSetting } from '#/modules/settings/index.server'
import { refused, wordsFor } from './action-result'
import type { ActionResult, OwnWords } from './action-result'

/** For the shadow week without Beds24: never called, because nothing is written before the cut-over. */
const NO_BEDS24: BookingWriter = {
  getBooking: () =>
    Promise.resolve({
      ok: false,
      error: { kind: 'unauthorized', detail: 'beds24 not configured' },
    }),
  writeGuestLink: () =>
    Promise.resolve({
      ok: false,
      error: { kind: 'unauthorized', detail: 'beds24 not configured' },
    }),
}

type LinkDeps =
  | { readonly kind: 'ok'; readonly deps: LinkAdminDeps }
  | { readonly kind: 'refused'; readonly message: string }

async function linkDeps(services: AppServices): Promise<LinkDeps> {
  const [job, graceDays]: [JobSettings, number] = await Promise.all([
    readJobSettings(services.db),
    getSetting(services.db, 'links.grace_days'),
  ])
  if (services.guestOrigin === null)
    return {
      kind: 'refused',
      message:
        'The guest address (GUEST_ORIGIN) is not set, so no link can be made.',
    }
  const writer = services.linkWriter ?? null
  if (services.beds24WritesEnabled === false && job.cutoverOn !== null)
    return {
      kind: 'refused',
      message:
        'Beds24 writes are switched off in this environment (they run in production only), so the link cannot be written.',
    }
  if (writer === null && job.cutoverOn !== null)
    return {
      kind: 'refused',
      message:
        'Beds24 is not connected, so the link cannot be read or written.',
    }
  return {
    kind: 'ok',
    deps: {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      source: writer === null ? NO_BEDS24 : writer(job.propertyId),
      lockWaitMs: services.lockWaitMs,
      settings: {
        cutoverOn: job.cutoverOn,
        graceDays,
        guestOrigin: services.guestOrigin,
        stayTimes: job.stayTimes,
      },
    },
  }
}

const LINK_ERRORS: OwnWords<ResendError | ReplaceLinkError> = {
  no_active_link:
    'This stay has no working link. Use "Replace link" to make one.',
  no_link:
    'This stay has no link yet. It is made when the booking is confirmed.',
  beds24_unavailable: 'Beds24 could not be reached. Try again in a minute.',
  not_in_beds24:
    'The link in Beds24 is missing or different. Use "Replace link" to write a new one.',
  not_current_link:
    'The link in Beds24 is missing or different. Use "Replace link" to write a new one.',
  stay_not_confirmed: 'Only a booked stay can get a new link.',
  wrong_stay: 'That link belongs to another stay. Reload the page.',
  not_active: 'The link changed meanwhile. Reload the page and try again.',
  active_link_exists:
    'The link changed meanwhile. Reload the page and try again.',
  invalid_origin: 'The guest address (GUEST_ORIGIN) is not a valid address.',
  invalid_grace_days: 'The link grace days setting is not valid.',
}

export async function resendLinkAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const deps = await linkDeps(services)
  if (deps.kind === 'refused') return refused(deps.message)
  const result = await resendLink(stayId, deps.deps)
  if (!result.ok) return refused(wordsFor(result.error, LINK_ERRORS))
  return {
    ok: true,
    message:
      result.value.from === 'beds24'
        ? 'This is the link Beds24 holds. Paste the message into the platform chat.'
        : 'Not in Beds24 yet (before the cut-over): this is the app’s link. Paste the message into the platform chat.',
    link: { url: result.value.url, messages: result.value.messages },
  }
}

export async function replaceLinkAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const deps = await linkDeps(services)
  if (deps.kind === 'refused') return refused(deps.message)
  const result = await replaceLink(stayId, deps.deps)
  if (!result.ok) return refused(wordsFor(result.error, LINK_ERRORS))
  const where = result.value.written
    ? 'It is written to Beds24.'
    : `It is not in Beds24 yet; the ${FREQUENT_RUN} writes it.`
  return {
    ok: true,
    message: `The old link no longer works. ${where} Send the new one in the platform chat. A leaked link may also need "New door code".`,
    link: { url: result.value.url, messages: result.value.messages },
  }
}
