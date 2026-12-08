// Browser side of problem reports (product spec 3.6, architecture 7.5): an outbox on the phone, so a report written
// without a connection is not lost. No Background Sync (iOS lacks it): the guest pages resend on the `online` event
// and on every page load of the stay.
//
// - Sending a report stores it first (IndexedDB, problem-outbox-idb.ts), then sends it. The server's answer clears it:
//   "sent" (saved, or saved before: the client id makes a replay harmless) and "refused" (the daily cap, the window
//   closed, a dead link: resending would not help). No answer at all (offline, a timeout) keeps it for later.
// - An entry holds only the category, the text, its client id (`crypto.randomUUID()`), when it was saved and the
//   stay's key: the SHA-256 of "outbox:" + the link token (not the database's token hash), so another stay's entries
//   are told apart without keeping the token. A page sends only the entries of its own stay, with its own token.
// - An entry that nothing sent for 14 days is deleted (OUTBOX_MAX_AGE_MS): a dead or never-reopened link must not
//   leave a guest's text on the phone for ever. Every listing and flush prunes the entries of all stays first.
// - The storage is a small seam (OutboxStore), so the logic is unit-tested with the in-memory store below.

export interface OutboxEntry {
  readonly clientId: string
  /** SHA-256 (hex) of "outbox:" + the link token. */
  readonly stayKey: string
  readonly category: string
  readonly message: string
  /** Epoch milliseconds; entries are sent oldest first. */
  readonly savedAt: number
}

export interface OutboxStore {
  readonly put: (entry: OutboxEntry) => Promise<void>
  readonly remove: (clientId: string) => Promise<void>
  readonly list: () => Promise<readonly OutboxEntry[]>
}

/** What to do with an entry after the server answered. */
export type SendVerdict = 'sent' | 'refused' | 'later'

export interface SendOutcome<TAnswer> {
  readonly verdict: SendVerdict
  /** The server's answer, for the page's message. */
  readonly answer: TAnswer
}

/** Sends one entry. Throws when the server cannot be reached (the entry then waits). */
export type SendEntry<TAnswer> = (
  entry: OutboxEntry,
) => Promise<SendOutcome<TAnswer>>

export type SubmitResult<TAnswer> =
  /** The server answered; the entry is cleared unless the verdict is `later`. */
  | { readonly kind: 'answered'; readonly outcome: SendOutcome<TAnswer> }
  /** No connection: saved on the phone, sent when the phone is back online. */
  | { readonly kind: 'saved'; readonly cause: SaveCause }
  /** The phone could not store it and the server could not be reached. */
  | { readonly kind: 'lost' }

/** Why nothing was answered: no connection, or the server failed (the report waits for a retry either way). */
export type SaveCause = 'offline' | 'server'

export interface FlushResult {
  readonly sent: number
  readonly refused: number
  /** Entries of this stay still on the phone after the flush. */
  readonly waiting: number
}

/**
 * How long an entry may wait on the phone, counted from when it was saved: 14 days. That is longer than a link
 * lives after check-out (links.grace_days plus a margin), so a report that could still be sent is never dropped
 * early, and a report whose link is dead is gone soon after.
 */
export const OUTBOX_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

const HEX = 16
const BYTE_HEX_DIGITS = 2

// Domain separation: the key is not the `guest_link.token_hash` column, so a phone and a database dump cannot be
// linked by it.
const STAY_KEY_PREFIX = 'outbox:'

/** The stay's key in the outbox: SHA-256 of "outbox:" + the link token, in hex (never the token itself). */
export async function stayKeyOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${STAY_KEY_PREFIX}${token}`),
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(HEX).padStart(BYTE_HEX_DIGITS, '0'),
  ).join('')
}

export function newOutboxEntry(input: {
  readonly stayKey: string
  readonly category: string
  readonly message: string
  readonly now: Date
}): OutboxEntry {
  return {
    clientId: crypto.randomUUID(),
    stayKey: input.stayKey,
    category: input.category,
    message: input.message,
    savedAt: input.now.getTime(),
  }
}

/** A fetch that never reached a server throws a TypeError; the browser may also say outright it is offline. */
function causeOf(error: unknown): SaveCause {
  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false
  return error instanceof TypeError || isOffline ? 'offline' : 'server'
}

type TrySend<TAnswer> =
  | { readonly ok: true; readonly outcome: SendOutcome<TAnswer> }
  | { readonly ok: false; readonly cause: SaveCause }

/** The send's outcome, or why the server did not answer. */
async function trySend<TAnswer>(
  send: SendEntry<TAnswer>,
  entry: OutboxEntry,
): Promise<TrySend<TAnswer>> {
  try {
    return { ok: true, outcome: await send(entry) }
  } catch (error: unknown) {
    return { ok: false, cause: causeOf(error) }
  }
}

async function clearIfDone(
  store: OutboxStore,
  entry: OutboxEntry,
  verdict: SendVerdict,
): Promise<void> {
  if (verdict === 'later') return
  // A failed delete only means one harmless replay later (the server knows the client id).
  await store.remove(entry.clientId).catch(() => undefined)
}

/** Stores the report, sends it, and clears it once the server has answered for good. */
export async function submitReport<TAnswer>(
  store: OutboxStore,
  entry: OutboxEntry,
  send: SendEntry<TAnswer>,
): Promise<SubmitResult<TAnswer>> {
  const stored = await store.put(entry).then(
    () => true,
    () => false,
  )
  const result = await trySend(send, entry)
  if (!result.ok) {
    return stored ? { kind: 'saved', cause: result.cause } : { kind: 'lost' }
  }
  if (stored) await clearIfDone(store, entry, result.outcome.verdict)
  return { kind: 'answered', outcome: result.outcome }
}

/**
 * Deletes every entry, of any stay, saved more than OUTBOX_MAX_AGE_MS before `now`. Returns what is left. A store
 * that cannot be read or written has nothing to prune here; the entries stay for the next try.
 */
export async function pruneExpired(
  store: OutboxStore,
  now: number = Date.now(),
): Promise<readonly OutboxEntry[]> {
  const all = await store.list().catch(() => [] as readonly OutboxEntry[])
  const expired = all.filter((entry) => now - entry.savedAt > OUTBOX_MAX_AGE_MS)
  await Promise.all(
    expired.map((entry) => store.remove(entry.clientId).catch(() => undefined)),
  )
  return all.filter((entry) => !expired.includes(entry))
}

/** This stay's entries still on the phone, oldest first (old entries of every stay are deleted first). */
export async function pendingReports(
  store: OutboxStore,
  stayKey: string,
  now: number = Date.now(),
): Promise<readonly OutboxEntry[]> {
  const all = await pruneExpired(store, now)
  return all
    .filter((entry) => entry.stayKey === stayKey)
    .sort((a, b) => a.savedAt - b.savedAt)
}

// One flush at a time per store, so the `online` event and a page load at the same moment never send twice.
const running = new WeakMap<OutboxStore, Promise<unknown>>()

async function flushNow<TAnswer>(
  store: OutboxStore,
  stayKey: string,
  send: SendEntry<TAnswer>,
  now: number,
): Promise<FlushResult> {
  const entries = await pendingReports(store, stayKey, now)
  let sent = 0
  let refused = 0
  for (const [index, entry] of entries.entries()) {
    const result = await trySend(send, entry)
    // Offline again (or the server failing): the rest waits for the next `online` event or page load.
    if (!result.ok) {
      return { sent, refused, waiting: entries.length - index }
    }
    const { outcome } = result
    await clearIfDone(store, entry, outcome.verdict)
    if (outcome.verdict === 'sent') sent += 1
    if (outcome.verdict === 'refused') refused += 1
  }
  return { sent, refused, waiting: entries.length - sent - refused }
}

/** Sends this stay's waiting entries, oldest first; stops at the first one the server cannot be reached for. */
export function flushOutbox<TAnswer>(
  store: OutboxStore,
  stayKey: string,
  send: SendEntry<TAnswer>,
  now: number = Date.now(),
): Promise<FlushResult> {
  const previous = running.get(store) ?? Promise.resolve()
  const next = previous
    .catch(() => undefined)
    .then(() => flushNow(store, stayKey, send, now))
  running.set(store, next)
  return next
}

/** An outbox in memory: for tests, and for a browser without IndexedDB (entries then live as long as the page). */
export function createMemoryOutbox(): OutboxStore {
  let entries: ReadonlyMap<string, OutboxEntry> = new Map()
  return {
    put: async (entry) => {
      entries = new Map(entries).set(entry.clientId, entry)
    },
    remove: async (clientId) => {
      const next = new Map(entries)
      next.delete(clientId)
      entries = next
    },
    list: async () => [...entries.values()],
  }
}
