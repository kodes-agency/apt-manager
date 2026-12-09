// The answer of every owner action on the stay page: done with a short plain message, or refused with the flow's
// typed error put in plain words. The word maps are typed by the flow's error union, so a new error code in a flow
// fails to compile here until it has its words, instead of reaching the owner as "That did not work (code)".

import type { ReadyMessages } from '#/flows/link-admin'

export type ActionResult =
  | {
      readonly ok: true
      readonly message: string
      /** Resend / Replace: the link with the ready English and Bulgarian chat messages. */
      readonly link?: { readonly url: string; readonly messages: ReadyMessages }
    }
  | {
      readonly ok: false
      readonly message: string
      /** Enter / edit guest: the fields the rules refused, each in plain words. */
      readonly fieldErrors?: readonly {
        readonly field: string
        readonly message: string
      }[]
    }

export const refused = (message: string): ActionResult => ({
  ok: false,
  message,
})
export const done = (message: string): ActionResult => ({ ok: true, message })

/** What the owner sees for every lock that was not free within 5 s. */
export const BUSY_MESSAGE = 'This stay is busy, try again in a moment.'
export const NOT_FOUND_MESSAGE =
  'This stay no longer exists. Go back to the list.'

/**
 * While door codes are paused (DOOR_CODES=off) the 5-minute run makes no keypad call, so an owner action that changes
 * a stay's codes waits for the switch. Every answer that would promise "the next run" says this instead.
 */
export const DOOR_CODES_PAUSED =
  'Door codes are paused (DOOR_CODES=off), so nothing changes on the keypad until they are switched back on.'

/** The errors more than one flow returns, with the words they share. */
const COMMON_ERRORS = {
  busy: BUSY_MESSAGE,
  not_found: NOT_FOUND_MESSAGE,
  stay_not_found: NOT_FOUND_MESSAGE,
  conflict:
    'Something else changed this stay at the same moment. Reload the page and try again.',
} as const satisfies Readonly<Record<string, string>>

export type CommonError = keyof typeof COMMON_ERRORS

/**
 * An action's own words: every code of the flow's error union that is not a shared one, and optionally its own words
 * for a shared code.
 */
export type OwnWords<TError extends string> = Readonly<
  Record<Exclude<TError, CommonError>, string> &
    Partial<Record<Extract<TError, CommonError>, string>>
>

/** The plain words for a flow error. Pass `result.error`, so the flow's error union picks the words it needs. */
export function wordsFor<TError extends CommonError>(error: TError): string
export function wordsFor<TError extends string>(
  error: TError,
  own: OwnWords<TError>,
): string
export function wordsFor(
  error: string,
  own: Readonly<Partial<Record<string, string>>> = {},
): string {
  const common: Readonly<Partial<Record<string, string>>> = COMMON_ERRORS
  // The types make the fallback unreachable; it stays for a value that slipped past them at run time.
  return own[error] ?? common[error] ?? `That did not work (${error}).`
}
