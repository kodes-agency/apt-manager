// The answer of every owner action on the stay page: done with a short plain message, or refused with the flow's
// typed error put in plain words. The word maps are typed by the flow's error union, so a new error code in a flow
// fails to compile here until it has its words, instead of reaching the owner as "That did not work (code)". Also the
// owner's words for a deliberate pause (decisions 132 and 152): what is paused, what paused it (the Railway variable,
// the setting, or both) and how to resume, for the header and the stay actions, so a pause always names its switch.

import type { ReadyMessages } from '#/flows/link-admin'
import type { Pause, PauseSource, Pauses } from '#/flows/scheduled/pauses'
import { FIELD_SPECS } from './settings-fields'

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
 * While door codes are paused (the DOOR_CODES switch or the owner's setting) the 5-minute run makes no keypad call, so
 * an owner action that changes a stay's codes waits for the pause to end. The stay page's dialogs say this before the
 * action; the action's own answer names what paused it (`doorCodesPausedWords` below).
 */
export const DOOR_CODES_PAUSED =
  'Door codes are paused, so nothing changes on the keypad until they are switched back on.'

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

// --- deliberate pauses ---------------------------------------------------------------------------------------

const VARIABLE: Readonly<Record<Pause, string>> = {
  door_codes: 'DOOR_CODES=off',
  guest_messages: 'GUEST_MESSAGES=off',
}

const SETTING: Readonly<Record<Pause, string>> = {
  door_codes: FIELD_SPECS['automation.door_codes_paused'].label,
  guest_messages: FIELD_SPECS['automation.guest_messages_paused'].label,
}

const has = (sources: readonly PauseSource[], source: PauseSource) =>
  sources.includes(source)

/** What paused it, for the brackets after "paused": `DOOR_CODES=off in Railway`, `"Pause door codes" in Settings`. */
export function pausedBy(
  pause: Pause,
  sources: readonly PauseSource[],
): string {
  const parts = [
    ...(has(sources, 'environment') ? [`${VARIABLE[pause]} in Railway`] : []),
    ...(has(sources, 'setting') ? [`"${SETTING[pause]}" in Settings`] : []),
  ]
  return parts.join(' and ')
}

/** How to end it: every switch that holds it must be turned back. */
export function howToResume(sources: readonly PauseSource[]): string {
  const steps = [
    ...(has(sources, 'environment') ? ['remove the variable in Railway'] : []),
    ...(has(sources, 'setting') ? ['untick the setting'] : []),
  ]
  const sentence = `${steps.join(' and ')} to resume.`
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

const EFFECT: Readonly<Record<Pause, string>> = {
  door_codes:
    'no code is made, changed or deleted on the keypads, and the daily keypad checks do not run',
  guest_messages: 'guests get their code on the guest page only',
}

const SUBJECT: Readonly<Record<Pause, string>> = {
  door_codes: 'Door codes are',
  guest_messages: 'Door-code messages in the booking chat are',
}

/** The header's line for one paused automation: a deliberate pause, not a fault, with the switch that ends it. */
export function pausedStepWords(
  pause: Pause,
  sources: readonly PauseSource[],
): string {
  return `${SUBJECT[pause]} paused on purpose (${pausedBy(pause, sources)}): ${EFFECT[pause]}. ${howToResume(sources)}`
}

/**
 * The sentence an owner action says instead of promising "the next run" while door codes are paused: the run makes
 * no keypad call, so nothing changes on the keypad until the pause ends.
 */
export function doorCodesPausedWords(sources: readonly PauseSource[]): string {
  return `Door codes are paused (${pausedBy('door_codes', sources)}), so nothing changes on the keypad until they are switched back on.`
}

/** That sentence while door codes are paused, or null while they run. */
export function doorCodesPausedNote(pauses: Pauses): string | null {
  return pauses.door_codes.length > 0
    ? doorCodesPausedWords(pauses.door_codes)
    : null
}
