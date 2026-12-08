// Browser only. The problem-report outbox in IndexedDB (problem-outbox.ts holds the logic). One database for the
// guest pages, one object store keyed by the client id. Where IndexedDB is missing or refused (a private window in
// an older browser), the outbox lives in memory for as long as the page is open.
import { createMemoryOutbox } from './problem-outbox'
import type { OutboxEntry, OutboxStore } from './problem-outbox'

const DB_NAME = 'guest-outbox'
const DB_VERSION = 1
const STORE = 'problem-reports'

function promised<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB'))
  })
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB_NAME, DB_VERSION)
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(STORE)) {
      request.result.createObjectStore(STORE, { keyPath: 'clientId' })
    }
  }
  return promised(request)
}

function isEntry(value: unknown): value is OutboxEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.clientId === 'string' &&
    typeof entry.stayKey === 'string' &&
    typeof entry.category === 'string' &&
    typeof entry.message === 'string' &&
    typeof entry.savedAt === 'number'
  )
}

let shared: OutboxStore | undefined

/** The page's outbox: IndexedDB when the browser has it, else memory. */
export function problemOutbox(): OutboxStore {
  if (shared) return shared
  if (typeof indexedDB === 'undefined') {
    shared = createMemoryOutbox()
    return shared
  }
  let opened: Promise<IDBDatabase> | undefined
  const database = () => {
    opened ??= openDatabase()
    return opened
  }
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await database()
    return promised(work(db.transaction(STORE, mode).objectStore(STORE)))
  }
  shared = {
    put: async (entry) => {
      // Only the outbox fields, whatever the caller's object carries.
      const { clientId, stayKey, category, message, savedAt } = entry
      await run('readwrite', (store) =>
        store.put({ clientId, stayKey, category, message, savedAt }),
      )
    },
    remove: async (clientId) => {
      await run('readwrite', (store) => store.delete(clientId))
    },
    list: async () => {
      const all: unknown[] = await run('readonly', (store) => store.getAll())
      return all.filter(isEntry)
    },
  }
  return shared
}
