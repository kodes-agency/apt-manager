// @ts-check
// The owner's installation is separate from guests. There is deliberately no admin cache.
const ownerWorker = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
)

ownerWorker.addEventListener('install', (event) =>
  event.waitUntil(ownerWorker.skipWaiting()),
)
ownerWorker.addEventListener('activate', (event) =>
  event.waitUntil(ownerWorker.clients.claim()),
)

/** @param {unknown} value */
function countOf(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, 9999)
    : 0
}
/** @param {unknown} kind */
function destination(kind) {
  if (kind === 'opened' || kind === 'completed' || kind === 'activity')
    return '/admin/activity'
  if (kind === 'problem') return '/admin/problems'
  if (kind === 'esti') return '/admin/esti'
  if (kind === 'test') return '/admin/notifications'
  return '/admin/alerts'
}

/** @param {PushMessageData|null} data */
function decodeNotice(data) {
  try {
    const json = data?.json()
    return {
      kind: json?.kind,
      count: countOf(json?.count),
      urgent: json?.urgent === true,
      badge: countOf(json?.badge),
    }
  } catch {
    // A push must always display a visible notification, even during a rolling update.
    return { kind: 'alerts', count: 0, urgent: false, badge: 0 }
  }
}

/** @param {ReturnType<typeof decodeNotice>} message */
function words({ kind, count, urgent }) {
  if (kind === 'test') return 'Notifications are working on this device.'
  if (kind === 'opened')
    return count > 1
      ? `${count} check-in links were opened for the first time.`
      : 'A check-in link was opened for the first time.'
  if (kind === 'completed')
    return count > 1
      ? `${count} online check-ins completed.`
      : 'A guest completed online check-in.'
  if (kind === 'activity')
    return 'Check-in links opened and forms completed. Tap to see guest activity.'
  if (kind === 'arrival')
    return count > 1
      ? `Check-in still incomplete on arrival day. Review ${count} alerts.`
      : 'Arrival day. A guest check-in is still incomplete.'
  if (kind === 'missing')
    return count > 1
      ? `${count} guest check-ins are still incomplete.`
      : 'A guest check-in is still incomplete.'
  if (kind === 'problem')
    return count > 1
      ? `${count} new guest reports. Open Problems to review.`
      : 'A guest reported a problem. Tap to review.'
  if (kind === 'esti') return 'An ЕСТИ reminder needs your attention.'
  if (count > 1)
    return urgent
      ? `${count} new alerts, including an urgent one.`
      : `${count} new alerts. Tap to review.`
  return urgent
    ? 'An urgent alert needs your attention.'
    : 'A new alert is ready to review.'
}

ownerWorker.addEventListener('push', (event) => {
  const notice = decodeNotice(event.data)
  const path = destination(notice.kind)
  const display = ownerWorker.registration.showNotification('Elegance Expo', {
    body: words(notice),
    icon: '/icons/owner-192.png',
    // One notification per independently delivered group. A subsequent routine
    // reminder must not replace an urgent one that the owner has yet to see.
    data: { path },
  })
  const nav = ownerWorker.navigator
  const badge =
    'setAppBadge' in nav
      ? notice.badge
        ? nav.setAppBadge(notice.badge)
        : nav.clearAppBadge()
      : Promise.resolve()
  event.waitUntil(Promise.all([display, badge.catch(() => undefined)]))
})

/**
 * An offline document can occupy the same URL with no inbox listener. Check
 * before consuming the click on focus, without navigating over a live form.
 * @param {WindowClient} client
 * @param {string} path
 * @returns {Promise<boolean>}
 */
function readyForTap(client, path) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => finish(false), 650)
    /** @param {boolean} ready */
    function finish(ready) {
      clearTimeout(timer)
      channel.port1.close()
      resolve(ready)
    }
    // Older pages reply 'ready' without checking for an expired session.
    channel.port1.onmessage = (event) => finish(event.data === 'authorized')
    try {
      client.postMessage({ type: 'owner-inbox-ready', path }, [channel.port2])
    } catch {
      // The window closed between matching and posting.
      finish(false)
    }
  })
}

ownerWorker.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const requested = event.notification.data?.path
  const path = [
    '/admin/activity',
    '/admin/alerts',
    '/admin/problems',
    '/admin/esti',
    '/admin/notifications',
  ].includes(requested)
    ? requested
    : '/admin/alerts'
  const url = new URL(path, ownerWorker.location.origin).href
  event.waitUntil(
    (async () => {
      const windows = await ownerWorker.clients.matchAll({ type: 'window' })
      // Never navigate over an unsaved form or a guest's page.
      const open = windows.find((client) => client.url === url)
      if (open && (await readyForTap(open, path))) {
        try {
          await open.focus()
          open.postMessage({ type: 'owner-inbox', path })
          return
        } catch {
          // A disappearing window should not swallow the tap.
        }
      }
      await ownerWorker.clients.openWindow(url)
    })(),
  )
})

// Network-only navigation. The fallback is static and contains no account or stay data.
ownerWorker.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || request.mode !== 'navigate') return
  const url = new URL(request.url)
  if (
    url.origin !== ownerWorker.location.origin ||
    !/^\/admin(?:\/|$)/.test(url.pathname)
  )
    return
  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#153c35"><title>Expo Host · Offline</title><style>body{background:#f5f6f2;color:#153c35;font:1rem/1.55 system-ui,sans-serif;margin:0;padding:12vh 1.25rem}main{max-width:23rem;margin:auto;padding:1.55rem;background:white;border-radius:1.25rem;border:1px solid #dfe5df}h1{font-size:1.75rem;line-height:1.2;letter-spacing:-.04em;margin:.75rem 0}strong{font-size:.77rem;letter-spacing:.1em;text-transform:uppercase}p{margin:.5rem 0 1.2rem}a{display:block;color:white;text-align:center;background:#153c35;padding:.8rem;border-radius:.8rem;font-weight:650;text-decoration:none}</style><body><main><strong>Elegance Expo</strong><h1>You’re offline</h1><p>Connect to the internet to see current stays and alerts. Private records aren’t saved on this device.</p><a href="">Try again</a></main></body></html>',
          {
            status: 503,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy':
                "default-src 'none'; style-src 'sha256-RgsEpduqMD+rMDlD5mR9XPyVdpeRxS1u2nE8k1NMJZ4='; frame-ancestors 'none'; base-uri 'none'",
            },
          },
        ),
    ),
  )
})
