import { createHash } from 'node:crypto'
import { describe, expect, test, vi } from 'vitest'
import {
  OUTBOX_MAX_AGE_MS,
  createMemoryOutbox,
  flushOutbox,
  newOutboxEntry,
  pendingReports,
  pruneExpired,
  stayKeyOf,
  submitReport,
} from './problem-outbox'
import type { OutboxEntry, OutboxStore, SendOutcome } from './problem-outbox'

const TOKEN_A = 'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789a'
const TOKEN_B = 'z7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789b'

type Answer = 'reported' | 'rate_limited'

/** A send that answers from a script and records what it was given. */
function scriptedSend(script: ReadonlyArray<SendOutcome<Answer> | 'network'>) {
  const calls: OutboxEntry[] = []
  let i = 0
  const send = async (entry: OutboxEntry): Promise<SendOutcome<Answer>> => {
    calls.push(entry)
    const step = script.at(Math.min(i, script.length - 1))
    i += 1
    if (step === 'network' || step === undefined) {
      throw new TypeError('Failed to fetch')
    }
    return step
  }
  return { send, calls }
}

const SENT: SendOutcome<Answer> = { verdict: 'sent', answer: 'reported' }
const REFUSED: SendOutcome<Answer> = {
  verdict: 'refused',
  answer: 'rate_limited',
}

async function entryFor(token: string, message = 'No hot water') {
  return newOutboxEntry({
    stayKey: await stayKeyOf(token),
    category: 'water',
    message,
    now: new Date('2027-01-10T12:00:00Z'),
  })
}

describe('stayKeyOf', () => {
  test('is the token’s SHA-256 in hex, never the token itself', async () => {
    const key = await stayKeyOf(TOKEN_A)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(key).not.toContain(TOKEN_A)
    expect(await stayKeyOf(TOKEN_A)).toBe(key)
    expect(await stayKeyOf(TOKEN_B)).not.toBe(key)
  })

  test('is not the database’s token hash: the phone and a database dump cannot be linked', async () => {
    const plain = createHash('sha256').update(TOKEN_A).digest('hex')
    const domainSeparated = createHash('sha256')
      .update(`outbox:${TOKEN_A}`)
      .digest('hex')
    const key = await stayKeyOf(TOKEN_A)
    expect(key).not.toBe(plain)
    expect(key).toBe(domainSeparated)
  })
})

describe('newOutboxEntry', () => {
  test('holds the category, the text, a fresh client id, the stay key and the time; nothing else', async () => {
    const entry = await entryFor(TOKEN_A)
    expect(Object.keys(entry).sort()).toEqual([
      'category',
      'clientId',
      'message',
      'savedAt',
      'stayKey',
    ])
    expect(entry.clientId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect((await entryFor(TOKEN_A)).clientId).not.toBe(entry.clientId)
  })
})

describe('submitReport', () => {
  test('saves first, sends, and clears the entry once the server has it', async () => {
    const store = createMemoryOutbox()
    const { send, calls } = scriptedSend([SENT])
    const entry = await entryFor(TOKEN_A)
    const result = await submitReport(store, entry, send)
    expect(result).toEqual({ kind: 'answered', outcome: SENT })
    expect(calls).toEqual([entry])
    expect(await store.list()).toEqual([])
  })

  test('without a connection the entry stays on the phone', async () => {
    const store = createMemoryOutbox()
    const { send } = scriptedSend(['network'])
    const entry = await entryFor(TOKEN_A)
    expect(await submitReport(store, entry, send)).toEqual({
      kind: 'saved',
      cause: 'offline',
    })
    expect(await store.list()).toEqual([entry])
  })

  test('a server error keeps the entry too, but is not called “offline”', async () => {
    const store = createMemoryOutbox()
    const entry = await entryFor(TOKEN_A)
    const send = async (): Promise<SendOutcome<Answer>> => {
      throw new Error('Internal Server Error')
    }
    expect(await submitReport(store, entry, send)).toEqual({
      kind: 'saved',
      cause: 'server',
    })
    expect(await store.list()).toEqual([entry])
  })

  test('a failure while the browser says it is offline counts as offline', async () => {
    const store = createMemoryOutbox()
    const send = async (): Promise<SendOutcome<Answer>> => {
      throw new Error('weird wrapper')
    }
    vi.stubGlobal('navigator', { onLine: false })
    try {
      expect(await submitReport(store, await entryFor(TOKEN_A), send)).toEqual({
        kind: 'saved',
        cause: 'offline',
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('a refusal (daily cap, window closed) clears the entry: resending would not help', async () => {
    const store = createMemoryOutbox()
    const { send } = scriptedSend([REFUSED])
    const result = await submitReport(store, await entryFor(TOKEN_A), send)
    expect(result).toEqual({ kind: 'answered', outcome: REFUSED })
    expect(await store.list()).toEqual([])
  })

  test('a server answer of “try later” keeps it', async () => {
    const store = createMemoryOutbox()
    const later: SendOutcome<Answer> = { verdict: 'later', answer: 'reported' }
    const { send } = scriptedSend([later])
    await submitReport(store, await entryFor(TOKEN_A), send)
    expect(await store.list()).toHaveLength(1)
  })

  test('when the phone cannot store it, it is still sent', async () => {
    const broken: OutboxStore = {
      ...createMemoryOutbox(),
      put: () => Promise.reject(new Error('QuotaExceededError')),
    }
    const { send, calls } = scriptedSend([SENT])
    const result = await submitReport(broken, await entryFor(TOKEN_A), send)
    expect(result.kind).toBe('answered')
    expect(calls).toHaveLength(1)
  })

  test('when it can neither store nor send, it says so', async () => {
    const broken: OutboxStore = {
      ...createMemoryOutbox(),
      put: () => Promise.reject(new Error('QuotaExceededError')),
    }
    const { send } = scriptedSend(['network'])
    expect(await submitReport(broken, await entryFor(TOKEN_A), send)).toEqual({
      kind: 'lost',
    })
  })
})

describe('flushOutbox', () => {
  test('sends this stay’s waiting entries, oldest first, and clears them; another stay’s stay', async () => {
    const store = createMemoryOutbox()
    const first = await entryFor(TOKEN_A, 'first')
    const second = {
      ...(await entryFor(TOKEN_A, 'second')),
      savedAt: first.savedAt + 1,
    }
    const other = await entryFor(TOKEN_B, 'other stay')
    await store.put(second)
    await store.put(other)
    await store.put(first)
    const { send, calls } = scriptedSend([SENT])
    const result = await flushOutbox(store, await stayKeyOf(TOKEN_A), send)
    expect(result).toEqual({ sent: 2, refused: 0, waiting: 0 })
    expect(calls.map((c) => c.message)).toEqual(['first', 'second'])
    expect(await store.list()).toEqual([other])
  })

  test('stops at the first network failure and keeps the rest', async () => {
    const store = createMemoryOutbox()
    await store.put(await entryFor(TOKEN_A, 'a'))
    await store.put({
      ...(await entryFor(TOKEN_A, 'b')),
      savedAt: Date.now() + 1,
    })
    const { send, calls } = scriptedSend(['network'])
    const result = await flushOutbox(store, await stayKeyOf(TOKEN_A), send)
    expect(result).toEqual({ sent: 0, refused: 0, waiting: 2 })
    expect(calls).toHaveLength(1)
  })

  test('counts refusals and clears them', async () => {
    const store = createMemoryOutbox()
    await store.put(await entryFor(TOKEN_A))
    const { send } = scriptedSend([REFUSED])
    expect(await flushOutbox(store, await stayKeyOf(TOKEN_A), send)).toEqual({
      sent: 0,
      refused: 1,
      waiting: 0,
    })
    expect(await store.list()).toEqual([])
  })

  test('two flushes at once send each entry once', async () => {
    const store = createMemoryOutbox()
    await store.put(await entryFor(TOKEN_A))
    const { send, calls } = scriptedSend([SENT])
    const key = await stayKeyOf(TOKEN_A)
    await Promise.all([
      flushOutbox(store, key, send),
      flushOutbox(store, key, send),
    ])
    expect(calls).toHaveLength(1)
  })

  test('a store that cannot be read sends nothing and says nothing waits', async () => {
    const broken: OutboxStore = {
      ...createMemoryOutbox(),
      list: () => Promise.reject(new Error('blocked')),
    }
    const { send, calls } = scriptedSend([SENT])
    expect(await flushOutbox(broken, 'k', send)).toEqual({
      sent: 0,
      refused: 0,
      waiting: 0,
    })
    expect(calls).toEqual([])
  })
})

describe('pendingReports', () => {
  test('lists only this stay’s waiting entries, oldest first', async () => {
    const store = createMemoryOutbox()
    const mine = await entryFor(TOKEN_A)
    await store.put(await entryFor(TOKEN_B))
    await store.put(mine)
    expect(await pendingReports(store, await stayKeyOf(TOKEN_A))).toEqual([
      mine,
    ])
  })
})

describe('expiry (privacy: nothing stays on the phone for ever)', () => {
  const NOW = new Date('2027-02-01T12:00:00Z').getTime()
  const fresh = (entry: OutboxEntry): OutboxEntry => ({
    ...entry,
    savedAt: NOW - OUTBOX_MAX_AGE_MS + 1000,
  })
  const stale = (entry: OutboxEntry): OutboxEntry => ({
    ...entry,
    savedAt: NOW - OUTBOX_MAX_AGE_MS - 1000,
  })

  test('the limit is 14 days', () => {
    expect(OUTBOX_MAX_AGE_MS).toBe(14 * 24 * 60 * 60 * 1000)
  })

  test('pruneExpired removes old entries of every stay and keeps the rest', async () => {
    const store = createMemoryOutbox()
    const keepA = fresh(await entryFor(TOKEN_A, 'keep a'))
    const keepB = fresh(await entryFor(TOKEN_B, 'keep b'))
    await store.put(stale(await entryFor(TOKEN_A, 'old a')))
    await store.put(stale(await entryFor(TOKEN_B, 'old b')))
    await store.put(keepA)
    await store.put(keepB)
    await pruneExpired(store, NOW)
    expect([...(await store.list())].map((e) => e.message).sort()).toEqual([
      'keep a',
      'keep b',
    ])
  })

  test('listing a stay’s entries prunes the old ones of other stays too', async () => {
    const store = createMemoryOutbox()
    const mine = fresh(await entryFor(TOKEN_A))
    await store.put(mine)
    await store.put(stale(await entryFor(TOKEN_B, 'other, old')))
    expect(await pendingReports(store, await stayKeyOf(TOKEN_A), NOW)).toEqual([
      mine,
    ])
    expect(await store.list()).toEqual([mine])
  })

  test('a flush prunes old entries of all stays without sending them', async () => {
    const store = createMemoryOutbox()
    await store.put(stale(await entryFor(TOKEN_A, 'mine, old')))
    await store.put(stale(await entryFor(TOKEN_B, 'other, old')))
    const { send, calls } = scriptedSend([SENT])
    const result = await flushOutbox(store, await stayKeyOf(TOKEN_A), send, NOW)
    expect(result).toEqual({ sent: 0, refused: 0, waiting: 0 })
    expect(calls).toEqual([])
    expect(await store.list()).toEqual([])
  })

  test('an entry exactly at the limit is kept; a store that cannot delete does not break the listing', async () => {
    const store = createMemoryOutbox()
    const edge = {
      ...(await entryFor(TOKEN_A)),
      savedAt: NOW - OUTBOX_MAX_AGE_MS,
    }
    await store.put(edge)
    expect(await pendingReports(store, edge.stayKey, NOW)).toEqual([edge])
    const stuck: OutboxStore = {
      ...store,
      remove: () => Promise.reject(new Error('blocked')),
    }
    await store.put(stale(await entryFor(TOKEN_A, 'old')))
    expect(await pendingReports(stuck, edge.stayKey, NOW)).toEqual([edge])
  })
})
