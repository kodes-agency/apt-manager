// Provider key names: `<prefix><stay short id>-<n>` (architecture 7.3). The prefix is per environment
// (`ACCESS_CODE_PREFIX`), so the app only ever touches its own codes; n counts up per stay and is never reused.
// SwitchBot lists, logs and shows these names, so they hold only the prefix, the short id and n: never a guest name.
import { SHORT_ID_PATTERN } from '#/shared/ids'

/**
 * The name of a stay's n-th code. `shortId` must be `stayShortId(...)` output; anything else (a name, an email) is
 * a programming error and throws a RangeError that does not repeat the value.
 */
export function providerKeyName(
  prefix: string,
  shortId: string,
  n: number,
): string {
  if (!SHORT_ID_PATTERN.test(shortId)) {
    throw new RangeError('A key name needs a stay short id from stayShortId')
  }
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError('A key name number is a whole number from 1')
  }
  return `${prefix}${shortId}-${n}`
}

/** n of a name made for this stay, or null for any other name. */
export function keyNumberOf(
  name: string,
  prefix: string,
  shortId: string,
): number | null {
  const head = `${prefix}${shortId}-`
  if (!name.startsWith(head)) return null
  const tail = name.slice(head.length)
  return /^[1-9]\d*$/.test(tail) ? Number(tail) : null
}

/** The next unused name for a stay, given every name its grants ever had (any status). */
export function nextKeyName(
  prefix: string,
  shortId: string,
  existingNames: readonly string[],
): string {
  const highest = existingNames.reduce(
    (max, name) => Math.max(max, keyNumberOf(name, prefix, shortId) ?? 0),
    0,
  )
  return providerKeyName(prefix, shortId, highest + 1)
}

/**
 * Whether a listed code is the app's own in this environment (decision 40). An empty prefix claims nothing: it
 * would match the owner's cleaner codes and the phase 0 `spike-` codes.
 */
export function isOwnCode(name: string, prefix: string): boolean {
  return prefix.length > 0 && name.startsWith(prefix)
}
