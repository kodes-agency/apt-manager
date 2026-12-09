// The server functions of the online check-in page (/s/$token/check-in). Each opens the guest link first (generic
// refusal, failure limit), then calls the work in check-in-work.ts for the stay the link opened. Every function that
// changes data is a POST; input is validated with Zod here and again by the flows. The form view is a GET.
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { z } from 'zod'
import type { AppServices } from '#/flows/services'
import { getServices } from '#/container'
import { guestTokenInput, openLinkForRequest } from './open-link'
import {
  acceptRules,
  confirmGuestCard,
  confirmPrivacy,
  loadCheckInForm,
  loadGuestDraft,
  saveGuestCard,
  submitForm,
} from './check-in-work'
import type { Unavailable } from './check-in-work'

/**
 * The language the check-in is stored with: the language switch's choice, else Bulgarian when the browser's first
 * language is Bulgarian. (Only stored as a note; the page itself picks its language with the ui helper.)
 */
function checkInLocale(
  acceptLanguage: string | undefined,
  override: string | undefined,
): 'en' | 'bg' {
  if (override === 'bg' || override === 'en') return override
  return /^\s*bg\b/i.test(acceptLanguage ?? '') ? 'bg' : 'en'
}

const UNAVAILABLE: Unavailable = { kind: 'unavailable' }
const MAX_ID_LENGTH = 64
const MAX_FIELD_LENGTH = 100
const MAX_IDENTITY_FIELDS = 20

/** The link opened for this request: its stay, or nothing (the guest sees the one generic page). */
async function withStay<T>(
  token: string,
  run: (services: AppServices, stayId: string) => Promise<T>,
): Promise<T | Unavailable> {
  const services = getServices()
  const opened = await openLinkForRequest(services, token)
  return opened.kind === 'ok' ? run(services, opened.stayId) : UNAVAILABLE
}

// The card as the form sends it: text values only; the flows parse every field again.
const identityInput = z
  .record(z.string().max(MAX_ID_LENGTH), z.string().max(MAX_FIELD_LENGTH))
  .refine((card) => Object.keys(card).length <= MAX_IDENTITY_FIELDS)
const dayInput = z.string().max(MAX_ID_LENGTH).nullable().optional()

const cardInput = guestTokenInput.extend({
  guestId: z.string().max(MAX_ID_LENGTH).optional(),
  identity: identityInput,
  arrivalOn: dayInput,
  departureOn: dayInput,
})

const saveInput = cardInput.extend({
  isLead: z.boolean().optional(),
  entryMethod: z.enum(['typed', 'scanned']),
})
const confirmInput = cardInput.extend({
  guestId: z.string().max(MAX_ID_LENGTH),
  entryMethod: z.enum(['typed', 'scanned']).optional(),
})
const versionInput = guestTokenInput.extend({
  version: z.number().int().min(1),
})
const formInput = guestTokenInput.extend({
  /** The `?lang=` choice of the language switch, if any. */
  lang: z.string().max(8).optional(),
})

/** The form: field rules, countries, house rules and the guests entered so far (names only). */
export const getCheckInForm = createServerFn({ method: 'GET' })
  .validator(formInput)
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) =>
      loadCheckInForm(
        services,
        stayId,
        checkInLocale(getRequestHeader('accept-language'), data.lang),
      ),
    ),
  )

/** A draft guest as typed (a POST, so the answer is never cached). Confirmed guests are never returned. */
export const getCheckInDraft = createServerFn({ method: 'POST' })
  .validator(guestTokenInput.extend({ guestId: z.string().max(MAX_ID_LENGTH) }))
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) =>
      loadGuestDraft(services, stayId, data.guestId),
    ),
  )

/** Saves a guest as a draft as the card is typed (decision 92). */
export const saveCheckInGuest = createServerFn({ method: 'POST' })
  .validator(saveInput)
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) =>
      saveGuestCard(services, stayId, {
        ...(data.guestId === undefined ? {} : { guestId: data.guestId }),
        ...(data.isLead === undefined ? {} : { isLead: data.isLead }),
        entryMethod: data.entryMethod,
        identity: data.identity,
        arrivalOn: data.arrivalOn ?? null,
        departureOn: data.departureOn ?? null,
      }),
    ),
  )

/** "Save guest": confirms the draft when the rules pass. */
export const confirmCheckInGuestCard = createServerFn({ method: 'POST' })
  .validator(confirmInput)
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) =>
      confirmGuestCard(services, stayId, {
        guestId: data.guestId,
        entryMethod: data.entryMethod ?? 'typed',
        identity: data.identity,
        arrivalOn: data.arrivalOn ?? null,
        departureOn: data.departureOn ?? null,
      }),
    ),
  )

/** The guest accepts the house rules of this version. */
export const acceptCheckInRules = createServerFn({ method: 'POST' })
  .validator(versionInput)
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) =>
      acceptRules(services, stayId, data.version),
    ),
  )

/** The lead guest confirms the other guests were told about the privacy notice. */
export const confirmCheckInPrivacyNotice = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) =>
      confirmPrivacy(services, stayId),
    ),
  )

/** Submits the check-in; a check-in it completes starts the door-code reconcile at once (check-in-work.ts). */
export const submitCheckInForm = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(({ data }) =>
    withStay(data.token, (services, stayId) => submitForm(services, stayId)),
  )

// The shapes the page works with, for the route components (type-only, so no server code reaches the browser).
export type {
  CheckInFormView,
  CountryView,
  DraftOutcome,
  FormOutcome,
  GuestOutcome,
  HouseRulesView,
  SimpleOutcome,
  SubmitOutcome,
} from './check-in-work'
export type { RuleHighlight } from '#/modules/settings'
