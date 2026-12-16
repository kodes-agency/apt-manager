// Every key in `integration_state`, in one list. The table is a plain key/value store with no foreign keys, so a
// typo or a forgotten key would only show at run time; with the list, the store takes `StateKey` (a typo does not
// compile) and checks each key again when it runs (a cast does not slip through). A `*` stands for an id. Add a key
// here before using it, with its owner and the shape of its value.
export const STATE_KEYS = [
  // modules/owner-push: the site's VAPID pair and owner devices, encrypted together in value_enc.
  'owner_push.registry',
  // integrations/beds24/postgres-token-store.ts: the access token, encrypted in `value_enc`, and its expiry.
  'beds24.access_token',
  // container.ts: Beds24's credit headers of the last call, `{ remaining?, resetsInSeconds?, requestCost?, at }`.
  'beds24.credits',
  // flows/pull-bookings.ts: when the last pull that applied everything started, `{ at }`.
  'beds24.pull_cursor',
  // flows/scheduled/pull-failures.ts: when the current run of failed pulls began, `{ at }`.
  'pull.first_failure_at',
  // platform/state/integration-state.ts (for the access flows): SwitchBot calls of one UTC day, `{ day, calls }`.
  'switchbot.calls',
  // flows/daily-access-checks.ts (key in platform/state/integration-state.ts): the last daily keypad cleanup, `{ at }`.
  'access.daily_cleanup_at',
  // flows/code-chat-attempts.ts: the chat send attempts of one grant (by grant id).
  'access.chat.*',
  // flows/copy-deletes.ts: the deletes of one grant's same-name keypad copies (by grant id).
  'access.dup.*',
  // flows/run-alert-checks.ts: a job's last clean finish (by job name), `{ at }`.
  'job.*.last_success',
] as const

type Pattern = (typeof STATE_KEYS)[number]
type KeyOf<TPattern> = TPattern extends `${infer Head}*${infer Tail}`
  ? `${Head}${string}${Tail}`
  : TPattern
type PrefixOf<TPattern> = TPattern extends `${infer Head}*` ? Head : never

/** A registered key: a fixed one, or a pattern with its id filled in. */
export type StateKey = KeyOf<Pattern>
/** The fixed part of a registered `<prefix>*` key, for reading or pruning all of one kind. */
export type StateKeyPrefix = PrefixOf<Pattern>

const escape = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const KEY_PATTERNS: ReadonlyArray<RegExp> = STATE_KEYS.map(
  (pattern) => new RegExp(`^${pattern.split('*').map(escape).join('.+')}$`),
)
const PREFIXES: ReadonlyArray<string> = STATE_KEYS.filter((pattern) =>
  pattern.endsWith('*'),
).map((pattern) => pattern.slice(0, -1))

export function isStateKey(key: string): key is StateKey {
  return KEY_PATTERNS.some((pattern) => pattern.test(key))
}

/** Throws for a key that is not in STATE_KEYS: a programming error, never a user's input. */
export function assertStateKey(key: string): asserts key is StateKey {
  if (!isStateKey(key)) {
    throw new Error(`${key} is not a registered integration_state key`)
  }
}

export function assertStateKeyPrefix(
  prefix: string,
): asserts prefix is StateKeyPrefix {
  if (!PREFIXES.includes(prefix)) {
    throw new Error(
      `${prefix} is not a registered integration_state key prefix`,
    )
  }
}
