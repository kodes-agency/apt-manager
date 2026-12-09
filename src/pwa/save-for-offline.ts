// Browser only. Registers the service worker (public/sw.js) and asks it to save this page and its built files, so
// the page opens again without a connection. The worker saves only allowlisted guest pages, and it saves the
// page the message comes from, never a URL in the message.
const WORKER_URL = '/sw.js'
const ASSET_PATH = '/assets/'
const TIMEOUT_MS = 15_000

/** `offline-copy`: the server could not be reached and this page is the copy saved earlier. */
export type OfflineSaveResult =
  'saved' | 'offline-copy' | 'failed' | 'unsupported'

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

function isReplyTo(id: string, data: unknown): data is { saved: unknown } {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === 'save-page-result' &&
    'id' in data &&
    data.id === id &&
    'saved' in data
  )
}

/** Resolves with the worker's answer to this request (another tab's or an earlier call's answer is ignored). */
function waitForReply(id: string): Promise<boolean> {
  let onMessage = (_event: MessageEvent<unknown>) => {}
  const reply = new Promise<boolean>((resolve) => {
    onMessage = (event) => {
      if (isReplyTo(id, event.data)) resolve(event.data.saved === true)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
  })
  return Promise.race([reply, timeout(false)]).finally(() =>
    navigator.serviceWorker.removeEventListener('message', onMessage),
  )
}

async function askWorkerToSave(fresh: boolean): Promise<boolean> {
  try {
    await navigator.serviceWorker.register(WORKER_URL, { scope: '/' })
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      timeout(null),
    ])
    if (!registration?.active) return false
    const id = requestId()
    const reply = waitForReply(id)
    registration.active.postMessage({
      type: 'save-page',
      id,
      fresh,
      assets: loadedAssets(),
    })
    return await reply
  } catch {
    return false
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
  if (isSavedCopy()) return 'offline-copy'
  if (!('serviceWorker' in navigator) || !('caches' in window))
    return 'unsupported'
  askToKeepSavedPages()
  return (await askWorkerToSave(options.fresh === true)) ? 'saved' : 'failed'
}

function askToKeepSavedPages(): void {
  try {
    void navigator.storage.persist().catch(() => false)
  } catch {
    // navigator.storage is missing in some older in-app browsers; saving still works.
  }
}
