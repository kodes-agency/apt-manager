// Loaded by sw.js in the same worker. A saved photo belongs to exactly one
// guide of one stay. Never take a URL from a message or the page's markup.
const PHOTO_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const PHOTO_PATH =
  /^(\/s\/[A-Za-z0-9_-]+)\/photos\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-f0-9-]{36})$/
const MAX_GUIDE_PHOTOS = 24

/** @param {string} key */
function parentGuide(key) {
  const { origin, pathname } = new URL(key)
  const part = PHOTO_PATH.exec(pathname)
  return part && origin + '/' + part[1].slice(1) + '/guides/' + part[2]
}

/** @param {Response} page */
function photoIds(page) {
  const list = page.headers.get('x-guide-photos')
  if (!list) return []
  const ids = list.split(',')
  if (ids.length > MAX_GUIDE_PHOTOS || !ids.every((id) => PHOTO_ID.test(id)))
    return null
  return ids
}

/** @param {Cache} cache @param {string} key @param {Response} copy */
async function listedPhoto(cache, key, copy) {
  const parent = parentGuide(key)
  if (!parent) return true
  if (copy.headers.get('content-type') !== 'image/webp') return false
  const page = await cache.match(parent, { ignoreVary: true })
  const id = key.slice(key.lastIndexOf('/') + 1)
  return (
    !!page &&
    !expiredPrivatePage(parent, page) &&
    !(await oldAssignment(cache, parent, page)) &&
    !!photoIds(page)?.includes(id)
  )
}

/** A revoked guide loses its pictures as well. @param {Cache} cache @param {string} key */
async function removePageAndPhotos(cache, key) {
  await cache.delete(key, { ignoreVary: true })
  if (!GUIDE_PAGE_PATH.test(new URL(key).pathname)) return
  await Promise.all(
    (await cache.keys())
      .filter((r) => parentGuide(r.url) === key)
      .map((r) => cache.delete(r)),
  )
}

/** Keep image bodies out of the HTML marker path. Clone before the page starts reading.
 * @param {Response} response @param {string} key
 */
async function settlePhoto(response, key) {
  const copy = isStorable(response) ? response.clone() : null
  const cache = await caches.open(PAGES)
  if (GONE.has(response.status)) await cache.delete(key, { ignoreVary: true })
  if (
    !copy ||
    expiredPrivatePage(key, copy) ||
    !(await listedPhoto(cache, key, copy))
  )
    return false
  await cache.put(key, stamped(copy))
  return true
}

/** A refresh can extend the stay. Only promise offline access through the new checkout.
 * @param {Cache} cache @param {string} key @param {boolean} download @param {number} until
 */
async function havePhoto(cache, key, download, until) {
  const current = await usableCopy(cache, key)
  if (current && Number(current.headers.get('x-guide-until')) >= until)
    return true
  if (!download) return false
  const response = await fetch(key, {
    cache: 'no-cache',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  return (
    (await settlePhoto(response, key)) &&
    Number(response.headers.get('x-guide-until')) >= until
  )
}

/**
 * The complete set is named by the authenticated guide response. An image
 * request cannot expand it. Two at a time bounds memory on a slow phone.
 * @param {string} key @param {boolean} download @param {Response} [shown]
 */
async function completePhotos(key, download, shown) {
  if (!GUIDE_PAGE_PATH.test(new URL(key).pathname)) return true
  const cache = await caches.open(PAGES)
  const parent = shown ?? (await usableCopy(cache, key))
  if (!parent) return false
  const until = Number(parent.headers.get('x-guide-until'))
  const ids = photoIds(parent)
  if (!ids) return false
  const prefix = key.replace('/guides/', '/photos/') + '/'
  const keys = ids.map((id) => prefix + id)
  if (download) {
    for (const entry of await cache.keys()) {
      if (entry.url.startsWith(prefix) && !keys.includes(entry.url))
        await cache.delete(entry)
    }
  }
  let complete = true
  for (let i = 0; i < keys.length; i += 2) {
    const pair = keys.slice(i, i + 2)
    const results = await Promise.all(
      pair.map((k) => havePhoto(cache, k, download, until)),
    )
    if (!results.every(Boolean)) complete = false
  }
  return complete
}

/** A failed picture must not prevent later guides being saved.
 * @param {string} key @returns {Promise<'kept'|'partial'>}
 */
async function saveGuidePictures(key) {
  return (await completePhotos(key, true).catch(() => false))
    ? 'kept'
    : 'partial'
}

/** A refreshed Home supersedes the shared route, door and Access for an old assignment,
 * even inside the normal refresh interval. Compare only copies under the same guest link.
 * @param {Cache} cache @param {string} key @param {Response} copy
 */
async function oldAssignment(cache, key, copy) {
  const marker = copy.headers.get('x-arrival-assignment')
  if (!marker) return false
  const path = new URL(key).pathname
  const stay = pageGroup(path)
  if (path === stay || path === stay + '/') return false
  const home = await cache.match(stayKey(stay), { ignoreVary: true })
  return (
    !!home &&
    savedAt(home) >= savedAt(copy) &&
    home.headers.get('x-arrival-assignment') !== marker
  )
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
