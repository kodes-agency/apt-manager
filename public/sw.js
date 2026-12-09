// @ts-check
// Hand-written service worker (decision 47; P0.4 check 10). Plain JavaScript, served as /sw.js.
//
// Only allowlisted pages are ever saved: guest pages (/s/…, phase 1) and the phase 0 test page. Admin pages show
// guest data, and the owner uses the same phone, so nothing outside the allowlist is touched.
// - Saveable pages: network first. A page answered online is saved (keyed without its query string). With no
//   connection, a server error (a 502 during a redeploy), a 429 (this address is throttled) or no answer within
//   NETWORK_TIMEOUT_MS, the saved copy is shown; a slow answer still refreshes the saved copy in the background. A
//   403, 404 or 410 deletes it (link replaced or stay over); for a stay's home or access page that is every saved
//   page of that stay (/s/<token>/…). A 429 never deletes anything: the door code must survive a throttled address.
// - Never saved: the check-in pages (/s/<token>/check-in; they list the companions' names). Every saved copy carries
//   an explicit `x-saved-at` stamp (the server's Date, or now when it has none). The saved pages of one stay
//   (/s/<token>/…) are deleted together, and only when none of them has been refreshed from the network for
//   MAX_COPY_AGE_MS: a guest on a long stay who only reopens the home page keeps the access page and its door code.
//   Pruning runs each time a page is saved and when a new version of the worker takes over.
// - Built files (/assets/*.js, .css, .woff2; names change with every build): cache first.
// - Never saved: redirected responses, responses from other origins, and `Cache-Control: no-store`.
// - Not touched: other paths, other origins, anything but GET, and byte-range requests (videos need 206 from the
//   server, decision 74).
//
// The first visit loads its files before this worker exists, so the page asks it to save the page and its built
// files (message { type: 'save-page' }; src/pwa/save-for-offline.ts). The page asks again, with `fresh: true`, when
// what it shows changes while it is open (a door code arrives): that save replaces a copy saved a moment ago. A saved copy is shown with a
// <meta name="saved-copy"> marker, so the page can say it may be out of date.
//
// The cache names never change: renaming them would delete every saved page at once, door codes included.
// `self` typed as the service worker scope (the checks in tsconfig.sw.json); the cast changes nothing at run time.
const worker = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
)
const PAGES = 'pages'
const ASSETS = 'assets'
const SAVEABLE_PATHS = ['/offline-check']
const SAVEABLE_PREFIXES = ['/s/']
const ASSET_PATH = /^\/assets\/[^/]+\.(?:js|css|woff2)$/
const MAX_ASSETS_PER_SAVE = 60
const NETWORK_TIMEOUT_MS = 4000
const GONE = new Set([403, 404, 410])
// The throttled answer (an address blocked for failed link opens): the saved copy is shown, and never forgotten.
const THROTTLED = 429
// Saved pages not refreshed for this long are deleted (the stay is over; a lockbox or static code should not stay on
// the phone).
const MAX_COPY_AGE_MS = 30 * 24 * 60 * 60 * 1000
// When a copy was saved (ms since 1970, set by this worker): what pruning goes by, not the response's own Date.
const SAVED_AT_HEADER = 'x-saved-at'
// The check-in pages list the companions' names and are never saved.
const CHECK_IN_PATH = /^\/s\/[^/]+\/check-in\/?$/
// A copy saved this recently came from the navigation that loaded the page; no second fetch for it.
const RECENT_MS = 60_000
// Added to a saved copy when it is shown, so the page knows it may be out of date (src/pwa/save-for-offline.ts).
const SAVED_COPY_MARKER = '<meta name="saved-copy" content="1">'

/** @param {URL} url */
function isSaveablePage(url) {
  if (url.origin !== self.location.origin) return false
  if (CHECK_IN_PATH.test(url.pathname)) return false
  return (
    SAVEABLE_PATHS.includes(url.pathname) ||
    SAVEABLE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  )
}

/** @param {URL} url */
function isAsset(url) {
  return url.origin === self.location.origin && ASSET_PATH.test(url.pathname)
}

/** One saved copy per page, whatever its query string. @param {URL} url */
function pageKey(url) {
  return `${url.origin}${url.pathname}`
}

// The stay's home page and its access page: both answer 404 only when the link itself is dead.
const STAY_ENTRY_PATH = /^(\/s\/[^/]+)(?:\/access)?\/?$/

/**
 * A dead link: forgets every saved page of that stay (home, access, check-in, guides, problem pages), so nothing
 * of it stays readable offline. Only that link's own `/s/<token>` pages go; other stays on the phone keep theirs.
 * @param {string} stayPath `/s/<token>`
 */
async function forgetStay(stayPath) {
  const cache = await caches.open(PAGES)
  const prefix = `${self.location.origin}${stayPath}`
  await Promise.all(
    (await cache.keys())
      .filter((request) => {
        const rest = request.url.slice(prefix.length)
        return (
          request.url.startsWith(prefix) && (rest === '' || rest[0] === '/')
        )
      })
      .map((request) => cache.delete(request)),
  )
}

/** @param {Response} response */
function isStorable(response) {
  if (!response.ok || response.redirected || response.type !== 'basic')
    return false
  const cacheControl = response.headers.get('cache-control') ?? ''
  return !/\bno-store\b/i.test(cacheControl)
}

/** When the server made this response (its Date header), or 0. @param {Response | undefined} response */
function madeAt(response) {
  const date = Date.parse(response?.headers.get('date') ?? '')
  return Number.isNaN(date) ? 0 : date
}

/**
 * The response with its saved-at stamp: the server's own Date (so a wrong phone clock cannot expire a copy early),
 * or now when there is none. Saved pages are always put through this.
 * @param {Response} response
 */
function stamped(response) {
  const headers = new Headers(response.headers)
  headers.set(SAVED_AT_HEADER, String(madeAt(response) || Date.now()))
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * When a saved copy was saved, or 0 if unknown: its stamp, else (a copy an earlier worker saved) its Date.
 * @param {Response | undefined} response
 */
function savedAt(response) {
  const stamp = Number(response?.headers.get(SAVED_AT_HEADER))
  return Number.isFinite(stamp) && stamp > 0 ? stamp : madeAt(response)
}

/** The pages that live and die together: one stay's `/s/<token>/…`, else the page on its own. @param {string} pathname */
function pageGroup(pathname) {
  const stay = /^\/s\/[^/]+(?=\/|$)/.exec(pathname)
  return stay ? stay[0] : pathname
}

/**
 * Deletes the saved pages of a stay when none of them was refreshed from the network for MAX_COPY_AGE_MS (the newest
 * stamp of the stay decides, so reopening only the home page keeps the access page too), and any saved check-in page
 * an earlier worker kept. A stay with no usable stamp is kept.
 */
async function pruneSavedPages() {
  const cache = await caches.open(PAGES)
  const now = Date.now()
  const saved = await Promise.all(
    (await cache.keys()).map(async (request) => {
      const { pathname } = new URL(request.url)
      const at = savedAt(await cache.match(request, { ignoreVary: true }))
      return {
        request,
        at,
        group: pageGroup(pathname),
        isCheckIn: CHECK_IN_PATH.test(pathname),
      }
    }),
  )
  /** @type {Map<string, number>} */
  const newest = new Map()
  for (const { at, group, isCheckIn } of saved) {
    if (!isCheckIn) newest.set(group, Math.max(newest.get(group) ?? 0, at))
  }
  await Promise.all(
    saved
      .filter(({ group, isCheckIn }) => {
        if (isCheckIn) return true
        const latest = newest.get(group) ?? 0
        return latest > 0 && now - latest > MAX_COPY_AGE_MS
      })
      .map(({ request }) => cache.delete(request)),
  )
}

/** The saved copy as shown: marked, so the page can say it is not fresh. @param {Response} saved */
async function markSavedCopy(saved) {
  const html = await saved.text()
  const headers = new Headers(saved.headers)
  headers.delete('content-length')
  headers.delete(SAVED_AT_HEADER)
  return new Response(
    html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}${SAVED_COPY_MARKER}`),
    { status: 200, headers },
  )
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * What a network answer means for the saved copy: save it, forget it (the link is dead) or leave it.
 * @param {Response} response
 * @param {string} key
 * @returns {Promise<unknown> | undefined}
 */
function settleSavedCopy(response, key) {
  if (isStorable(response)) {
    const copy = response.clone()
    return caches
      .open(PAGES)
      .then((cache) => cache.put(key, stamped(copy)))
      .then(pruneSavedPages)
  }
  if (GONE.has(response.status)) {
    const entry = STAY_ENTRY_PATH.exec(new URL(key).pathname)
    if (entry) return forgetStay(entry[1])
    return caches.open(PAGES).then((cache) => cache.delete(key))
  }
  return undefined
}

/**
 * Saves or forgets the page once the network answers. Called synchronously from the fetch handler, so the copy
 * is taken before the browser reads the body. Saving never delays or breaks the answer: a failed write (storage
 * full) only loses the saved copy.
 * @param {ExtendableEvent} event
 * @param {Promise<Response>} network
 * @param {string} key
 */
function refreshSavedCopy(event, network, key) {
  event.waitUntil(
    network.then((response) => settleSavedCopy(response, key)).catch(() => {}),
  )
}

/**
 * @param {Promise<Response>} network
 * @param {string} key
 */
async function networkFirst(network, key) {
  const savedCopy = async () => {
    const saved = await (
      await caches.open(PAGES)
    ).match(key, {
      ignoreVary: true,
    })
    return saved ? markSavedCopy(saved) : undefined
  }
  try {
    const response = await withTimeout(network, NETWORK_TIMEOUT_MS)
    if (response.status >= 500 || response.status === THROTTLED)
      return (await savedCopy()) ?? response
    return response
  } catch {
    // No connection, or no answer yet: show the saved copy if there is one, otherwise keep waiting.
    return (await savedCopy()) ?? network
  }
}

/** @param {FetchEvent} event */
async function cacheFirst(event) {
  const { request } = event
  const cache = await caches.open(ASSETS)
  const saved = await cache.match(request, { ignoreVary: true })
  if (saved) return saved
  const response = await fetch(request)
  if (isStorable(response)) {
    event.waitUntil(cache.put(request, response.clone()).catch(() => {}))
  }
  return response
}

worker.addEventListener('install', () => {
  void worker.skipWaiting()
})

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([PAGES, ASSETS])
      for (const name of await caches.keys()) {
        if (!keep.has(name)) await caches.delete(name)
      }
      await pruneSavedPages().catch(() => {})
      await worker.clients.claim()
    })(),
  )
})

worker.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  if (request.mode === 'navigate' && isSaveablePage(url)) {
    const network = fetch(request)
    const key = pageKey(url)
    refreshSavedCopy(event, network, key)
    event.respondWith(networkFirst(network, key))
  } else if (isAsset(url)) {
    event.respondWith(cacheFirst(event))
  }
})

/**
 * Saves the sender's own page (never a URL from the message), unless the navigation that loaded it has just done
 * so, and never over a newer copy. Then the built files it lists; one that fails does not undo the page.
 * `fresh`: what the page shows has changed since it loaded (a door code or the backup code appeared), so a copy
 * saved a moment ago is out of date and is replaced.
 * @param {URL} page
 * @param {boolean} fresh
 * @returns {Promise<boolean>} whether a copy of the page is saved
 */
async function savePageItself(page, fresh) {
  const pages = await caches.open(PAGES)
  const key = pageKey(page)
  const existing = await pages.match(key, { ignoreVary: true })
  if (!fresh && existing && Date.now() - madeAt(existing) < RECENT_MS)
    return true
  const response = await fetch(page, { cache: 'no-cache' })
  if (!isStorable(response)) return false
  const current = await pages.match(key, { ignoreVary: true })
  if (!current || madeAt(current) <= madeAt(response)) {
    await pages.put(key, stamped(response))
  }
  return true
}

/**
 * @param {URL} page
 * @param {URL[]} assets
 * @param {boolean} fresh
 */
async function savePage(page, assets, fresh) {
  if (!(await savePageItself(page, fresh))) return false
  const savedAssets = await caches.open(ASSETS)
  await Promise.allSettled(
    assets.map(async (asset) => {
      if (await savedAssets.match(asset)) return
      const file = await fetch(asset)
      if (isStorable(file)) await savedAssets.put(asset, file)
    }),
  )
  return true
}

worker.addEventListener('message', (event) => {
  const { data, source } = event
  if (typeof data !== 'object' || data === null || data.type !== 'save-page')
    return
  if (!source || !('url' in source)) return
  const page = new URL(source.url)
  const reply = (/** @type {boolean} */ saved) =>
    source.postMessage({ type: 'save-page-result', id: data.id, saved })
  if (!isSaveablePage(page)) {
    reply(false)
    return
  }
  /** @type {unknown[]} */
  const listed = Array.isArray(data.assets) ? data.assets : []
  const assets = listed
    .filter((asset) => typeof asset === 'string')
    .map((asset) => new URL(asset, self.location.origin))
    .filter(isAsset)
    .slice(0, MAX_ASSETS_PER_SAVE)
  const fresh = data.fresh === true
  event.waitUntil(savePage(page, assets, fresh).then(reply, () => reply(false)))
})
