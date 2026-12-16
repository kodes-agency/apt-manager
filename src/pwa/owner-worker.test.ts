import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, test, vi } from 'vitest'

const source = readFileSync('public/owner-sw.js', 'utf8')
const origin = 'https://owner.example.test'
type Handler = (event: Record<string, unknown>) => void

function worker(openPath = '/admin/settings', live = true) {
  const events = new Map<string, Handler>()
  const showNotification = vi.fn(
    async (_title: string, _details: NotificationOptions) => undefined,
  )
  const setAppBadge = vi.fn(async (_count: number) => undefined)
  const clearAppBadge = vi.fn(async () => undefined)
  const openWindow = vi.fn(async (_url: string) => undefined)
  const tab = {
    url: origin + openPath,
    focus: vi.fn(async () => undefined),
    postMessage: vi.fn((message: { type: string }, ports?: MessagePort[]) => {
      if (message.type === 'owner-inbox-ready' && live)
        ports?.[0]?.postMessage('authorized')
    }),
  }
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
    MessageChannel,
    setTimeout,
    clearTimeout,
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

  test('a routine reminder never replaces the preceding urgent alert', async () => {
    const app = worker()
    await app.push({ kind: 'alerts', count: 1, urgent: true, badge: 1 })
    await app.push({ kind: 'missing', count: 1, urgent: false, badge: 2 })
    const messages = app.showNotification.mock.calls.map(
      ([, options]) => options,
    )
    expect(messages).toHaveLength(2)
    expect(messages[0].body).toContain('urgent')
    expect(messages[1].body).toContain('incomplete')
    expect(messages.every((options) => !options.tag)).toBe(true)
  })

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
    expect(app.tab.postMessage).toHaveBeenCalledWith({
      type: 'owner-inbox',
      path: '/admin/alerts',
    })
    expect(app.openWindow).not.toHaveBeenCalled()
  })

  test('an existing ЕСТИ window receives an explicit reminder without navigating away', async () => {
    const app = worker('/admin/esti')
    await app.click('/admin/esti')
    expect(app.tab.focus).toHaveBeenCalledOnce()
    expect(app.tab.postMessage).toHaveBeenCalledWith({
      type: 'owner-inbox',
      path: '/admin/esti',
    })
    expect(app.openWindow).not.toHaveBeenCalled()
  })

  test.each(['navigate', 'ready'])(
    'an unverified tab replying %s cannot be focused after sign-out',
    async (reply) => {
      const app = worker('/admin/esti')
      app.tab.postMessage.mockImplementationOnce((_message, ports) =>
        ports?.[0]?.postMessage(reply),
      )
      await app.click('/admin/esti')
      expect(app.tab.focus).not.toHaveBeenCalled()
      expect(app.openWindow).toHaveBeenCalledWith(origin + '/admin/esti')
    },
  )
  test('a notification tap after reconnect reopens the destination over a silent offline page', async () => {
    vi.useFakeTimers()
    try {
      const app = worker('/admin/alerts', false)
      const offline = await app.get('/admin/alerts')
      expect(offline).toBeInstanceOf(Response)
      const click = app.click('/admin/alerts')
      await vi.advanceTimersByTimeAsync(1000)
      await click
      const [message, ports] = app.tab.postMessage.mock.calls[0]
      expect(message).toEqual({
        type: 'owner-inbox-ready',
        path: '/admin/alerts',
      })
      expect(ports).toHaveLength(1)
      expect(app.tab.focus).not.toHaveBeenCalled()
      expect(app.openWindow).toHaveBeenCalledWith(origin + '/admin/alerts')
    } finally {
      vi.useRealTimers()
    }
  })
  test('a disappearing window reopens the requested destination', async () => {
    const app = worker('/admin/problems')
    app.tab.focus.mockRejectedValueOnce(Error('closed'))
    await app.click('/admin/problems')
    expect(app.openWindow).toHaveBeenCalledWith(origin + '/admin/problems')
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
