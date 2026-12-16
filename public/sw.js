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
// - The files every page head names (the web app manifest and the favicons, HEAD_FILES): saved with each page, then
//   the saved copy first, refreshed from the network in the background (their names never change). Safari holds a
//   page's load until its manifest arrives, so a saved page must not wait on the network for it.
// - Never saved: redirected responses, responses from other origins, and `Cache-Control: no-store`.
// - Not touched: other paths, other origins, anything but GET, and byte-range requests (videos need 206 from the
//   server, decision 74).
//
// The first visit loads its files before this worker exists, so the page asks it to save the page and its built
// files (message { type: 'save-page' }; src/pwa/save-for-offline.ts). The page asks again, with `fresh: true`, when
// what it shows changes while it is open (a door code arrives): that save replaces a copy saved a moment ago. A saved copy is shown with a
// <meta name="saved-copy"> marker, so the page can say it may be out of date.
//
// The whole stay (decision 169): once the guest is checked in, the home page sends the list of the stay's pages
// (message { type: 'save-stay' }; src/routes/s.$token/-guest/stay-pages.ts): home, access, report and each guide the
// stay sees. The worker takes only paths of the sender's own /s/<token> in those shapes (STAY_PAGE_PATH), at most
// MAX_STAY_PAGES, in the sender's language (its `lang`), and fetches them one at a time like a page saving itself:
// after the first complete save a recent copy can be reused. A copy is replaced only by a storable answer, together
// with the built files its HTML names (the page never loaded them); a 403/404/410 forgets as a navigation would; a
// 429, a 5xx or no connection ends the run and deletes nothing. A saved guide the list no longer names (unpublished,
// hidden) is deleted. The list is kept per stay (the STAYS cache, forgotten with the stay's pages), so a page can
// tell the guest the whole stay is saved.
//
// The cache names never change: renaming them would delete every saved page at once, door codes included.
// `self` typed as the service worker scope (the checks in tsconfig.sw.json); the cast changes nothing at run time.
const worker = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
)
worker.importScripts('/guide-photos-sw.js')
const PAGES = 'pages'
const ASSETS = 'assets'
const SAVEABLE_PATHS = ['/offline-check']
const SAVEABLE_PREFIXES = ['/s/']
const ASSET_PATH = /^\/assets\/[^/]+\.(?:js|css|woff2)$/
// Must match HEAD_FILES in src/shared/app-icons.ts (src/platform/service-worker-lists.test.ts compares them).
const HEAD_FILES = [
  '/manifest.webmanifest',
  '/icons/favicon.svg',
  '/icons/favicon-32.png',
  '/icons/apple-touch-icon.png',
]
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
const CHECK_IN_PATH = /^\/s\/[^/]+\/check-in\/?$/i
// A copy saved this recently came from the navigation that loaded the page; no second fetch for it.
const RECENT_MS = 60_000
// Added to a saved copy when it is shown, so the page knows it may be out of date (src/pwa/save-for-offline.ts).
const SAVED_COPY_MARKER = '<meta name="saved-copy" content="1">'
// The last stay list of each stay (`/s/<token>` -> { pages, lang }), so the pages can say the whole stay is saved.
const STAYS = 'stays'
// What a stay list may name, under the sender's own /s/<token>: its home, access and report pages and its guides.
const STAY_PAGE_PATH =
  /^\/s\/[A-Za-z0-9_-]+(?:\/access|\/report|\/guides\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/
// Each page opens the link on the server (decision 121), so a list is capped (stay-pages.ts has the same number).
const MAX_STAY_PAGES = 30
// How old a saved copy may be before a stay list fetches it again: the door code page soon (a code may have been
// confirmed since), the other pages twice a day (guides rarely change). The page on screen refreshes itself anyway.
const ACCESS_REFRESH_MS = 15 * 60 * 1000
const PAGE_REFRESH_MS = 12 * 60 * 60 * 1000
// The router matches the route name in any case. Keep the token and the cache key case-sensitive.
const ACCESS_PAGE_PATH = /^\/s\/[^/]+\/access\/?$/i

// The access page and any Home with Wi-Fi include credentials in their serialized loader data.
// Drop the whole response at checkout. Older access pages without a deadline also fail closed.
// A Home without Wi-Fi (including any older Home) has no Wi-Fi deadline and stays available.
/** @param {string} key @param {Response} response */
function expiredPrivatePage(key, response) {
  const url = new URL(key)
  const path = url.pathname
  if (!isSaveablePage(url) && !PHOTO_PATH.test(path)) return true
  const access = ACCESS_PAGE_PATH.test(path)
  const guide = GUIDE_PAGE_PATH.test(path) || PHOTO_PATH.test(path)
  const header = response.headers.get(
    guide ? 'x-guide-until' : access ? 'x-access-until' : 'x-wifi-until',
  )
  if (!access && !guide && header === null) return false
  const deadline = Number(header)
  return (
    !Number.isFinite(deadline) ||
    deadline <= Math.max(Date.now(), madeAt(response))
  )
}

/** @param {Cache} cache @param {string} key */
async function usableCopy(cache, key) {
  const copy = await cache.match(key, { ignoreVary: true })
  if (
    copy &&
    (expiredPrivatePage(key, copy) || !(await listedPhoto(cache, key, copy)))
  ) {
    await cache.delete(key, { ignoreVary: true })
    return undefined
  }
  return copy
}
const GUIDE_PAGE_PATH = /^\/s\/[^/]+\/guides\/[^/]+$/

/** @param {URL} url */
function isSaveablePage(url) {
  if (url.origin !== self.location.origin) return false
  if (CHECK_IN_PATH.test(url.pathname)) return false
  return (
    SAVEABLE_PATHS.includes(url.pathname) ||
    (SAVEABLE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) &&
      (STAY_PAGE_PATH.test(url.pathname) ||
        ACCESS_PAGE_PATH.test(url.pathname)))
  )
}

/** @param {URL} url */
function isAsset(url) {
  return url.origin === self.location.origin && ASSET_PATH.test(url.pathname)
}

/** @param {URL} url */
function isHeadFile(url) {
  return (
    url.origin === self.location.origin && HEAD_FILES.includes(url.pathname)
  )
}

/** One saved copy per page, whatever its query string. @param {URL} url */
function pageKey(url) {
  return `${url.origin}${url.pathname}`
}

// The stay's home page and its access page: both answer 404 only when the link itself is dead.
const STAY_ENTRY_PATH = /^(\/s\/[^/]+)(?:\/access)?\/?$/i

/**
 * A dead link: forgets every saved page of that stay (home, access, check-in, guides, problem pages), so nothing
 * of it stays readable offline. Only that link's own `/s/<token>` pages go; other stays on the phone keep theirs.
 * @param {string} stayPath `/s/<token>`
 */
async function forgetStay(stayPath) {
  const cache = await caches.open(PAGES)
  const prefix = `${self.location.origin}${stayPath}`
  await (await caches.open(STAYS)).delete(prefix)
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
      const at = savedAt(await usableCopy(cache, request.url))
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
  await forgetListsWithoutPages(cache)
}

/**
 * Deletes the stay list of every stay with no saved page left (pruned, or saved by an earlier worker), so a list
 * never outlives its pages. @param {Cache} pages
 */
async function forgetListsWithoutPages(pages) {
  const kept = new Set(
    (await pages.keys()).map((request) => {
      const url = new URL(request.url)
      return `${url.origin}${pageGroup(url.pathname)}`
    }),
  )
  const lists = await caches.open(STAYS)
  await Promise.all(
    (await lists.keys())
      .filter((request) => !kept.has(request.url))
      .map((request) => lists.delete(request)),
  )
}

/** @param {Response} saved @param {string} key */
async function markSavedCopy(saved, key) {
  const marker = (await completePhotos(key, false, saved).catch(() => false))
    ? SAVED_COPY_MARKER
    : '<meta name="saved-copy" content="incomplete">'
  const html = await saved.text()
  const headers = new Headers(saved.headers)
  headers.delete('content-length')
  headers.delete(SAVED_AT_HEADER)
  return new Response(
    html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}${marker}`),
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
  if (PHOTO_PATH.test(new URL(key).pathname)) return settlePhoto(response, key)
  if (response.ok && expiredPrivatePage(key, response))
    return caches.open(PAGES).then((cache) => removePageAndPhotos(cache, key))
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
    return caches.open(PAGES).then((cache) => removePageAndPhotos(cache, key))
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
    const saved = await usableCopy(await caches.open(PAGES), key)
    if (!saved || PHOTO_PATH.test(new URL(key).pathname)) return saved
    return markSavedCopy(saved, key)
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
      const keep = new Set([PAGES, ASSETS, STAYS])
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
  if (
    (request.mode === 'navigate' && isSaveablePage(url)) ||
    (url.origin === self.location.origin &&
      !url.search &&
      PHOTO_PATH.test(url.pathname))
  ) {
    const network = fetch(request)
    const key = pageKey(url)
    refreshSavedCopy(event, network, key)
    event.respondWith(networkFirst(network, key))
  } else if (isAsset(url)) {
    event.respondWith(cacheFirst(event))
  } else if (isHeadFile(url)) {
    const network = fetch(request)
    const key = pageKey(url)
    // The copy is taken here, before the page reads the body; a slow or failed refresh only keeps the old copy.
    event.waitUntil(
      withTimeout(network, NETWORK_TIMEOUT_MS)
        .then((response) => {
          if (!isStorable(response)) return undefined
          const copy = response.clone()
          return caches.open(ASSETS).then((cache) => cache.put(key, copy))
        })
        .catch(() => {}),
    )
    event.respondWith(savedFirst(network, key))
  }
})

/**
 * The saved copy of a head file at once, else the network's answer.
 * @param {Promise<Response>} network
 * @param {string} key
 */
async function savedFirst(network, key) {
  const saved = await (
    await caches.open(ASSETS)
  ).match(key, { ignoreVary: true })
  return saved ?? network
}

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
  const existing = await usableCopy(pages, key)
  if (!fresh && existing && Date.now() - madeAt(existing) < RECENT_MS)
    return true
  const response = await fetch(page, { cache: 'no-cache' })
  if (
    GONE.has(response.status) ||
    (response.ok && expiredPrivatePage(key, response))
  ) {
    await settleSavedCopy(response, key)
    return false
  }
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
  if (!(await completePhotos(pageKey(page), true))) return false
  const headFiles = HEAD_FILES.map(
    (path) => new URL(path, self.location.origin),
  )
  return saveAssets([...assets, ...headFiles])
}

/**
 * Saves missing files independently. A missing script or stylesheet prevents
 * a prefetched route from working offline. Fonts and icons can fall back.
 * @param {URL[]} assets
 */
async function saveAssets(assets) {
  const savedAssets = await caches.open(ASSETS)
  const results = await Promise.allSettled(
    assets.map(async (asset) => {
      if (await savedAssets.match(asset, { ignoreVary: true })) return true
      const file = await fetch(asset)
      if (!isStorable(file)) return false
      await savedAssets.put(asset, file)
      return true
    }),
  )
  return results.every(
    (result, i) =>
      !/\.(js|css)$/.test(assets[i].pathname) ||
      (result.status === 'fulfilled' && result.value),
  )
}

/**
 * The built files a page's HTML names (its scripts, styles, preloaded fonts and route chunks): a page saved without
 * being opened has loaded none of them, and without its route's chunk it would not start offline.
 * @param {string} html
 */
function assetsIn(html) {
  const named = html.match(/\/assets\/[^"'\s<>?#]+/g) ?? []
  return [...new Set(named)]
    .map((path) => new URL(path, self.location.origin))
    .filter(isAsset)
    .slice(0, MAX_ASSETS_PER_SAVE)
}

/**
 * The sender's stay (`/s/<token>`) and the language its pages are in (its `lang`, or '' for the browser's own).
 * @param {URL} page
 */
function stayOf(page) {
  const stay = /^\/s\/[A-Za-z0-9_-]+(?=\/|$)/.exec(page.pathname)
  const lang = page.searchParams.get('lang')
  return {
    stayPath: stay ? stay[0] : null,
    lang: lang === 'en' || lang === 'bg' ? lang : '',
  }
}

/** @param {string} stayPath */
const stayKey = (stayPath) => `${self.location.origin}${stayPath}`

/**
 * The stay's last list, if every page on it still has a saved copy: then the whole stay opens offline.
 * @param {string | null} stayPath
 */
async function isStaySaved(stayPath) {
  if (stayPath === null) return false
  const list = await (await caches.open(STAYS)).match(stayKey(stayPath))
  if (!list) return false
  const { pages } = /** @type {{ pages: string[] }} */ (await list.json())
  if (!pages.includes(stayPath) || !pages.includes(`${stayPath}/access`))
    return false
  const saved = await caches.open(PAGES)
  const copies = await Promise.all(
    pages.map(async (path) => {
      const key = `${self.location.origin}${path}`
      return (
        !!(await usableCopy(saved, key)) && (await completePhotos(key, false))
      )
    }),
  )
  return copies.every(Boolean)
}

/**
 * The paths of a stay list the worker accepts: the sender's own stay's pages in the known shapes, each once, at most
 * MAX_STAY_PAGES. Anything else in the message is ignored.
 * @param {string} stayPath
 * @param {unknown} listed
 * @returns {string[]}
 */
function stayPagesOf(stayPath, listed) {
  if (!Array.isArray(listed)) return []
  const pages = listed.filter(
    (path) =>
      typeof path === 'string' &&
      STAY_PAGE_PATH.test(path) &&
      pageGroup(path) === stayPath,
  )
  return [...new Set(pages)].slice(0, MAX_STAY_PAGES)
}

/** @param {string} path */
const refreshAgeOf = (path) =>
  ACCESS_PAGE_PATH.test(path) ? ACCESS_REFRESH_MS : PAGE_REFRESH_MS

/**
 * Fetches one page of a stay list unless its saved copy is recent enough, as a page saving itself would. `kept`: a
 * copy is saved; `dropped`: the page is gone and so is its copy (a guide no longer open); `stop`: the run ends and
 * nothing more is fetched (a 429, a 5xx, no connection, or the link itself is dead and the stay forgotten).
 * @param {string} path
 * @param {string} lang
 * @param {boolean} refresh an older copy could predate check-in or be in a different language
 * @returns {Promise<'kept' | 'partial' | 'dropped' | 'stop'>}
 */
async function saveListedPage(path, lang, refresh) {
  const url = new URL(path, self.location.origin)
  const key = pageKey(url)
  const pages = await caches.open(PAGES)
  const existing = await usableCopy(pages, key)
  const age = Date.now() - savedAt(existing)
  if (existing && !refresh && age < refreshAgeOf(path)) {
    // Repair an interrupted save from an earlier worker before counting it.
    if (
      (await saveAssets(assetsIn(await existing.text()))) &&
      (await saveGuidePictures(key)) === 'kept'
    )
      return 'kept'
  }
  if (lang) url.searchParams.set('lang', lang)
  const response = await fetch(url, { cache: 'no-cache' }).catch(() => null)
  if (response === null) return 'stop'
  if (response.ok && expiredPrivatePage(key, response)) {
    await removePageAndPhotos(pages, key)
    return 'stop'
  }
  if (isStorable(response)) {
    const html = await response.clone().text()
    // Publish the HTML last. Losing the connection mid-save must leave the
    // last working copy intact, never a new page without its route chunk.
    if (!(await saveAssets(assetsIn(html)))) return 'stop'
    const current = await pages.match(key, { ignoreVary: true })
    if (!current || madeAt(current) <= madeAt(response)) {
      await pages.put(key, stamped(response))
    }
    return saveGuidePictures(key)
  }
  if (GONE.has(response.status)) {
    await settleSavedCopy(response, key)
    return GUIDE_PAGE_PATH.test(path) ? 'dropped' : 'stop'
  }
  return 'stop'
}

/**
 * Deletes the stay's saved guides that the list no longer names (unpublished, hidden, or no longer open to it).
 * @param {string} stayPath
 * @param {string[]} listed
 */
async function dropUnlistedGuides(stayPath, listed) {
  const cache = await caches.open(PAGES)
  const keep = new Set(listed.map((path) => `${self.location.origin}${path}`))
  const guides = `${self.location.origin}${stayPath}/guides/`
  await Promise.all(
    (await cache.keys())
      .filter((request) => {
        const key = parentGuide(request.url) ?? request.url
        return key.startsWith(guides) && !keep.has(key)
      })
      .map((request) => cache.delete(request)),
  )
}

/**
 * Saves a stay list one page at a time, so the server sees one page load at a time; true when the whole list is
 * saved. The list is remembered only then, and only the pages that are still there.
 * @param {string} stayPath
 * @param {string[]} pages
 * @param {string} lang
 */
async function saveStay(stayPath, pages, lang) {
  await dropUnlistedGuides(stayPath, pages)
  const lists = await caches.open(STAYS)
  const before = await lists.match(stayKey(stayPath))
  const previous = before
    ? /** @type {{ lang?: string, pages: string[] }} */ (await before.json())
    : null
  // An access page saved seconds before check-in still has no code. Trust
  // its age only after a full save in the same language.
  const refresh = previous === null || previous.lang !== lang
  // An interrupted update can leave usable pages, but the old list cannot
  // vouch for a new guide or for a change of language.
  if (
    previous &&
    (refresh || pages.some((path) => !previous.pages.includes(path)))
  )
    await lists.delete(stayKey(stayPath))
  /** @type {string[]} */
  const kept = []
  let complete = true
  for (const path of pages) {
    const outcome = await saveListedPage(path, lang, refresh)
    if (outcome === 'stop') return false
    if (outcome === 'partial') complete = false
    if (outcome !== 'dropped') kept.push(path)
  }
  if (!complete) return false
  await lists.put(
    stayKey(stayPath),
    new Response(JSON.stringify({ pages: kept, lang }), {
      headers: { 'content-type': 'application/json' },
    }),
  )
  return true
}

/**
 * The stay saves under way, by stay: a second list for the same stay waits for the first rather than fetching too.
 * @type {Map<string, Promise<boolean>>}
 */
const staySaves = new Map()

/**
 * @param {string} stayPath
 * @param {string[]} pages
 * @param {string} lang
 */
function saveStayOnce(stayPath, pages, lang) {
  const running = staySaves.get(stayPath)
  if (running) return running
  const run = saveStay(stayPath, pages, lang).finally(() =>
    staySaves.delete(stayPath),
  )
  staySaves.set(stayPath, run)
  return run
}

/**
 * @param {ExtendableMessageEvent} event
 * @param {URL} page
 * @param {(saved: boolean) => void} reply
 */
function onSaveStay(event, page, reply) {
  const { stayPath, lang } = stayOf(page)
  const pages = stayPath ? stayPagesOf(stayPath, event.data.pages) : []
  if (
    stayPath === null ||
    !isSaveablePage(page) ||
    !pages.includes(stayPath) ||
    !pages.includes(`${stayPath}/access`)
  ) {
    reply(false)
    return
  }
  event.waitUntil(
    saveStayOnce(stayPath, pages, lang).then(reply, () => reply(false)),
  )
}

/**
 * @param {ExtendableMessageEvent} event
 * @param {URL} page
 * @param {(saved: boolean, stay?: boolean, pending?: boolean) => void} reply
 */
function onSavePage(event, page, reply) {
  const { data } = event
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
  event.waitUntil(
    savePage(page, assets, fresh)
      .then(async (saved) => {
        if (!saved) return reply(false)
        const { stayPath } = stayOf(page)
        const pending = stayPath && staySaves.get(stayPath)
        if (pending) {
          // Access can open before the last guide is saved. Confirm this page
          // now and update the same request when the whole list is ready.
          reply(true, false, true)
          if (!(await pending.catch(() => false))) return reply(true)
        }
        reply(true, await isStaySaved(stayPath))
      })
      .catch(() => reply(false)),
  )
}

worker.addEventListener('message', (event) => {
  const { data, source } = event
  if (typeof data !== 'object' || data === null) return
  if (data.type !== 'save-page' && data.type !== 'save-stay') return
  if (!source || !('url' in source)) return
  const page = new URL(source.url)
  const reply = (
    /** @type {boolean} */ saved,
    /** @type {boolean} */ stay = false,
    /** @type {boolean} */ pending = false,
  ) =>
    source.postMessage({
      type: `${data.type}-result`,
      id: data.id,
      saved,
      stay,
      ...(pending ? { pending: true } : {}),
    })
  if (data.type === 'save-stay') onSaveStay(event, page, reply)
  else onSavePage(event, page, reply)
})
