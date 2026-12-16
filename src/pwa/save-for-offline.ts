// Browser only. Registers the service worker (public/sw.js) and asks it to save this page and its built files, so
// the page opens again without a connection. The worker saves only allowlisted guest pages, and it saves the
// page the message comes from, never a URL in the message. After check-in the home page also sends the stay's page
// list (saveStayForOffline, decision 169); the worker takes from it only pages of the sender's own stay.
const WORKER_URL = '/sw.js'
const ASSET_PATH = '/assets/'
const TIMEOUT_MS = 15_000
// The worker fetches up to 30 pages one by one. Once this page is confirmed,
// keep listening for the slower result without holding up the first hint.
const STAY_TIMEOUT_MS = 120_000

/**
 * `offline-copy`: the server could not be reached and this page is the copy saved earlier. `stay-saved`: this page
 * is saved, and so is every page of the stay's list (home, access, report, guides), so the whole stay opens offline.
 */
export type OfflineSaveResult =
  'saved' | 'stay-saved' | 'offline-copy' | 'failed' | 'unsupported'

interface WorkerReply {
  readonly saved: boolean
  /** The whole stay is saved (save-page replies only). */
  readonly stay: boolean
}

const NO_REPLY: WorkerReply = { saved: false, stay: false }

/** The built files this page loaded (scripts, styles); the worker keeps only /assets/* on this origin. */
function loadedAssets(): Array<string> {
  return performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => new URL(name).pathname.startsWith(ASSET_PATH))
}

function timeout<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), TIMEOUT_MS))
}

type SaveMessage =
  | {
      readonly type: 'save-page'
      readonly fresh: boolean
      readonly assets: readonly string[]
    }
  | { readonly type: 'save-stay'; readonly pages: readonly string[] }

function isReplyTo(
  type: SaveMessage['type'],
  id: string,
  data: unknown,
): data is { saved: unknown; stay?: unknown; pending?: unknown } {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === `${type}-result` &&
    'id' in data &&
    data.id === id &&
    'saved' in data
  )
}

/** Resolves with the worker's answer to this request (another tab's or an earlier call's answer is ignored). */
function waitForReply(
  type: SaveMessage['type'],
  id: string,
  onPageSaved?: () => void,
): Promise<WorkerReply> {
  return new Promise<WorkerReply>((resolve) => {
    let timer = setTimeout(() => finish(NO_REPLY), TIMEOUT_MS)
    function finish(answer: WorkerReply) {
      clearTimeout(timer)
      navigator.serviceWorker.removeEventListener('message', onMessage)
      resolve(answer)
    }
    function onMessage(event: MessageEvent<unknown>) {
      if (!isReplyTo(type, id, event.data)) return
      const { saved, stay, pending } = event.data
      if (type === 'save-page' && saved === true && pending === true) {
        // A slow or interrupted stay save must not undo the page confirmation.
        clearTimeout(timer)
        timer = setTimeout(
          () => finish({ saved: true, stay: false }),
          STAY_TIMEOUT_MS,
        )
        onPageSaved?.()
        return
      }
      finish({ saved: saved === true, stay: stay === true })
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
  })
}

async function askWorker(
  message: SaveMessage,
  onPageSaved?: () => void,
): Promise<WorkerReply> {
  try {
    // The guest worker and its photo helper share a contract. Always check
    // both scripts for updates, even when the helper is HTTP-cached.
    await navigator.serviceWorker.register(WORKER_URL, {
      scope: '/',
      updateViaCache: 'none',
    })
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      timeout(null),
    ])
    if (!registration?.active) return NO_REPLY
    const id = requestId()
    const reply = waitForReply(message.type, id, onPageSaved)
    registration.active.postMessage({ ...message, id })
    return await reply
  } catch {
    return NO_REPLY
  }
}

/** crypto.randomUUID is missing before iOS 15.4; the id only has to be unique within this tab. */
function requestId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** The worker marks the saved copy when it shows it instead of a fresh page (public/sw.js). */
export function isSavedCopy(): boolean {
  return document.querySelector('meta[name="saved-copy"]') !== null
}

export interface SaveOptions {
  /** This page is ready while other pages of the stay are still being saved. */
  readonly onPageSaved?: () => void
  /**
   * What the page shows has changed since it loaded (a door code or the backup code appeared). The worker then
   * replaces a copy it saved a moment ago, which it otherwise keeps as fresh enough.
   */
  readonly fresh?: boolean
}

/**
 * Saves this page for offline use. A saved copy shown without a connection is not saved again.
 * Asks the browser to keep the saved pages (Safari otherwise may clear them after 7 days without a visit).
 */
export async function saveForOffline(
  options: SaveOptions = {},
): Promise<OfflineSaveResult> {
  if (isSavedCopy())
    return document.querySelector(
      'meta[name="saved-copy"][content="incomplete"]',
    )
      ? 'failed'
      : 'offline-copy'
  if (!('serviceWorker' in navigator) || !('caches' in window))
    return 'unsupported'
  askToKeepSavedPages()
  const reply = await askWorker(
    {
      type: 'save-page',
      fresh: options.fresh === true,
      assets: loadedAssets(),
    },
    options.onPageSaved,
  )
  if (!reply.saved) return 'failed'
  return reply.stay ? 'stay-saved' : 'saved'
}

/**
 * Asks the worker to save the stay's pages (stay-pages.ts builds the list), one at a time; true when every page is
 * saved. Nothing is sent for an empty list, from a saved copy shown offline, or where saving is not supported.
 */
export async function saveStayForOffline(
  pages: readonly string[],
): Promise<boolean> {
  if (pages.length === 0 || isSavedCopy()) return false
  if (!('serviceWorker' in navigator) || !('caches' in window)) return false
  askToKeepSavedPages()
  return (await askWorker({ type: 'save-stay', pages })).saved
}

function askToKeepSavedPages(): void {
  try {
    void navigator.storage.persist().catch(() => false)
  } catch {
    // navigator.storage is missing in some older in-app browsers; saving still works.
  }
}
