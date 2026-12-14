// The deliberate pauses (decisions 132 and 152). Keypad changes and messages the app posts to a booking chat can each be
// stopped on purpose by an environment switch (`DOOR_CODES=off`, `GUEST_MESSAGES=off`) or by the owner's setting
// (`automation.door_codes_paused`, `automation.guest_messages_paused`). Either one pauses, and both act the same way;
// the sources are kept so the words can say how to resume. A pause only stops calls: it never changes a stored code.
// Pure.
import type { AppServices } from '../services'

export const PAUSES = ['door_codes', 'guest_messages'] as const
/** What a deliberate pause stops. */
export type Pause = (typeof PAUSES)[number]

/** What switched a pause on: the environment switch, or the owner's setting. */
export type PauseSource = 'environment' | 'setting'

/** What paused each automation, the environment first. An empty list: it runs. */
export type Pauses = Readonly<Record<Pause, readonly PauseSource[]>>

/** The owner's two pause settings, as the job settings read them. */
export type OwnerPauses = Readonly<Record<Pause, boolean>>

export type PauseSwitches = Pick<
  AppServices,
  'doorCodesEnabled' | 'guestMessagesEnabled'
>

function sourcesOf(
  environmentOff: boolean,
  setting: boolean,
): readonly PauseSource[] {
  return [
    ...(environmentOff ? (['environment'] as const) : []),
    ...(setting ? (['setting'] as const) : []),
  ]
}

/** The environment switches and the owner's settings together: the one place that decides what is paused. */
export function pausesOf(switches: PauseSwitches, owner: OwnerPauses): Pauses {
  return {
    door_codes: sourcesOf(!switches.doorCodesEnabled, owner.door_codes),
    guest_messages: sourcesOf(
      !switches.guestMessagesEnabled,
      owner.guest_messages,
    ),
  }
}

export const isPaused = (pauses: Pauses, pause: Pause): boolean =>
  pauses[pause].length > 0

/** Nothing paused: for callers and tests that have no settings to read. */
export const NO_PAUSES: Pauses = { door_codes: [], guest_messages: [] }
