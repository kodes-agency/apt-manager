import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, test, vi } from 'vitest'

const source = readFileSync('public/owner-sw.js', 'utf8')
const origin = 'https://owner.example.test'
type Handler = (event: Record<string, unknown>) => void

function worker(openPath = '/admin/settings') {
  const events = new Map<string, Handler>()
  const showNotification = vi.fn(
    async (_title: string, _details: NotificationOptions) => undefined,
  )
  const setAppBadge = vi.fn(async (_count: number) => undefined)
  const clearAppBadge = vi.fn(async () => undefined)
  const openWindow = vi.fn(async (_url: string) => undefined)
  const tab = { url: origin + openPath, focus: vi.fn(), postMessage: vi.fn() }
  const self = {
    registration: { showNotification },
    location: { origin },
    navigator: { setAppBadge, clearAppBadge },
    clients: { matchAll: async () => [tab], openWindow },
    addEventListener: (name: string, handler: Handler) =>
      events.set(name, handler),
  }
  runInNewContext(source, {
    self,
    URL,
    Response,
    fetch: async () => {
      throw Error('offline')
    },
  })
  function dispatch(name: string, input: Record<string, unknown>) {
    const listener = events.get(name)
    if (!listener) throw Error('missing handler')
    let task: Promise<unknown> | undefined
    const wait = (promise: Promise<unknown>) => {
      task = promise
    }
    listener({ ...input, waitUntil: wait, respondWith: wait })
    return task
  }
  const push = (value: unknown) =>
    dispatch('push', { data: { json: () => value } })
  const click = (path: string) =>
    dispatch('notificationclick', {
      notification: { data: { path }, close: vi.fn() },
    })
  const get = (path: string, method = 'GET') =>
    dispatch('fetch', {
      request: { mode: 'navigate', method, url: origin + path },
    })
  return {
    push,
    click,
    get,
    dispatch,
    tab,
    showNotification,
    setAppBadge,
    clearAppBadge,
    openWindow,
  }
}

describe('owner worker', () => {
  test.each([
    ['activity', '/admin/activity'],
    ['opened', '/admin/activity'],
    ['completed', '/admin/activity'],
    ['arrival', '/admin/alerts'],
    ['missing', '/admin/alerts'],
    ['problem', '/admin/problems'],
    ['esti', '/admin/esti'],
    ['alerts', '/admin/alerts'],
    ['test', '/admin/notifications'],
    ['arbitrary', '/admin/alerts'],
  ])(
    'a visible %s notification contains only the approved category, count and destination',
    async (kind, path) => {
      const app = worker()
      await app.push({
        kind,
        count: 2,
        badge: 3,
        body: 'private guest name',
        url: 'https://remote.example.test',
      })
      expect(app.showNotification).toHaveBeenCalledOnce()
      const [title, options] = app.showNotification.mock.calls[0]
      expect(title).toBe('Elegance Expo')
      expect(options.data).toEqual({ path })
      expect(options.body).toBeTruthy()
      expect(JSON.stringify(options)).not.toMatch(
        /private guest|remote\.example/,
      )
      expect(app.setAppBadge).toHaveBeenCalledWith(3)
      await app.click(path)
      expect(app.openWindow).toHaveBeenCalledWith(origin + path)
      expect(app.tab.focus).not.toHaveBeenCalled()
    },
  )

  test('an unreadable message still shows a visible alert and clears the badge', async () => {
    const app = worker()
    await app.dispatch('push', {
      data: {
        json() {
          throw Error('invalid')
        },
      },
    })
    expect(app.showNotification.mock.calls[0][1].body).toContain('new alert')
    expect(app.clearAppBadge).toHaveBeenCalledOnce()
  })

  test('a tampered click goes only to Alerts and focuses an existing inbox', async () => {
    const app = worker('/admin/alerts')
    await app.click('https://remote.example.test')
    expect(app.tab.focus).toHaveBeenCalledOnce()
    expect(app.tab.postMessage).toHaveBeenCalledWith({ type: 'owner-inbox' })
    expect(app.openWindow).not.toHaveBeenCalled()
  })

  test('a failed navigation shows a static, script-free screen and never intercepts guest or write requests', async () => {
    const app = worker()
    expect(app.get('/s/example')).toBeUndefined()
    expect(app.get('/admin/alerts', 'POST')).toBeUndefined()
    const fallback = await app.get('/admin/alerts?token=secret')
    if (!(fallback instanceof Response))
      throw Error('expected offline response')
    const body = await fallback.text()
    expect(body).not.toMatch(/secret|<script/)
    expect(fallback.headers.get('cache-control')).toBe('no-store')
    const css = body.match(/<style>(.*?)<\/style>/)?.[1] ?? ''
    expect(css.length).toBeGreaterThan(0)
    const hash = createHash('sha256').update(css).digest('base64')
    expect(fallback.headers.get('content-security-policy')).toContain(
      "style-src 'sha256-" + hash + "'",
    )
  })
})
