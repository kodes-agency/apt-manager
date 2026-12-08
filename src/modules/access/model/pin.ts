// PIN rules: random digits of `access.pin_length`, no trivial patterns, unique among the codes on that keypad, and
// the reuse of a shown PIN when a grant is replaced (decision 67). Randomness comes in through `PinRandom`, so
// tests are predictable; the app passes `cryptoPinRandom`.
import { randomInt } from 'node:crypto'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

/** SwitchBot accepts a 6 to 12-digit passcode (research note, createKey). */
export const PIN_MIN_LENGTH = 6
export const PIN_MAX_LENGTH = 12

/** Draws before giving up; with 6 digits a clash is very rare, so running out means something is wrong. */
export const MAX_PIN_DRAWS = 50

/**
 * Open question (P0.1 step 14): can a second code on the same keypad reuse a PIN that is still listed? Until
 * answered, a replacement on the same door (date change, time override) gets a new PIN and the owner is alerted
 * (decision 67). On the other door (room move) the PIN is always reused.
 */
export const SAME_DOOR_PIN_REUSE = false as boolean

/** A uniform whole number in [0, maxExclusive). */
export type PinRandom = (maxExclusive: number) => number

export const cryptoPinRandom: PinRandom = (maxExclusive) =>
  randomInt(maxExclusive)

export type PinError = 'invalid_length' | 'no_free_pin'

const DIGITS = 10

/** Each digit one up (or one down) from the last, wrapping 9 to 0: 123456, 890123, 654321. */
function isRun(digits: readonly number[], step: 1 | -1): boolean {
  return digits.every(
    (d, i) => i === 0 || d === ((digits[i - 1] ?? 0) + step + DIGITS) % DIGITS,
  )
}

/** A short block repeated: 777777, 121212, 123123, 12341234. */
function isRepeatedBlock(pin: string): boolean {
  for (let period = 1; period <= pin.length / 2; period += 1) {
    if ([...pin].every((c, i) => i < period || c === pin[i - period])) {
      return true
    }
  }
  return false
}

/** Patterns a guest, a neighbour or a guesser would try first ("no trivial patterns", architecture 7.3). */
export function isTrivialPin(pin: string): boolean {
  const digits = [...pin].map(Number)
  return isRun(digits, 1) || isRun(digits, -1) || isRepeatedBlock(pin)
}

export interface GeneratePinInput {
  readonly length: number
  readonly random: PinRandom
  /** PINs already on (or headed for) this keypad: other live grants and listed codes. */
  readonly taken: ReadonlySet<string>
}

function isValidLength(length: number): boolean {
  return (
    Number.isInteger(length) &&
    length >= PIN_MIN_LENGTH &&
    length <= PIN_MAX_LENGTH
  )
}

/** A new random PIN, or an error if the length is out of range or no acceptable PIN came up. */
export function generatePin(input: GeneratePinInput): Result<string, PinError> {
  if (!isValidLength(input.length)) return err('invalid_length')
  for (let draw = 0; draw < MAX_PIN_DRAWS; draw += 1) {
    const pin = Array.from({ length: input.length }, () =>
      String(input.random(DIGITS)),
    ).join('')
    if (!isTrivialPin(pin) && !input.taken.has(pin)) return ok(pin)
  }
  return err('no_free_pin')
}

export interface ReplacedPin {
  readonly pin: string | null
  readonly firstShownAt: Date | null
  readonly accessPointId: string
}

/**
 * The replaced grant's PIN, when the new grant may keep it: it was shown (otherwise a fresh PIN costs the guest
 * nothing), it goes to another door or same-door reuse is allowed, and no other code on that keypad has it.
 */
export function reusablePin(
  replaced: ReplacedPin,
  targetAccessPointId: string,
  takenByOthers: ReadonlySet<string>,
): string | null {
  if (!replaced.pin || !replaced.firstShownAt) return null
  const sameDoor = replaced.accessPointId === targetAccessPointId
  if (sameDoor && !SAME_DOOR_PIN_REUSE) return null
  return takenByOthers.has(replaced.pin) ? null : replaced.pin
}
