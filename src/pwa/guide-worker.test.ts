// Exercise the real worker functions against an in-memory Cache with controlled
// server failures. Browser tests separately cover registration and navigation.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, test } from 'vitest'

const source =
  readFileSync('public/guide-photos-sw.js', 'utf8') +
  '\n' +
  readFileSync('public/sw.js', 'utf8')
const origin = 'https://stay.example'
const path = '/s/Token-9/guides/entrance'
const guide = origin + path
const picture = (id: string) => origin + '/s/Token-9/photos/entrance/' + id

function reply(body: string, until: number, id?: string) {
  const headers = new Headers({
    'x-guide-until': String(until),
    'content-type': body.startsWith('<head') ? 'text/html' : 'image/webp',
  })
  if (id) headers.set('x-guide-photos', id)
  const response = new Response(body, { headers })
  Object.defineProperty(response, 'type', { value: 'basic' })
  return response
}

function phone() {
  let now = Date.now()
  const server = {
    id: crypto.randomUUID(),
    until: now + 60_000,
    down: false,
    timeout: false,
    images: 0,
  }
  const cache = new Map<string, Response>()
  const local = {
    match: async (key: string) => cache.get(key)?.clone(),
    put: async (key: string, value: Response) => cache.set(key, value.clone()),
    keys: async () => [...cache.keys()].map((url) => new Request(url)),
    delete: async (key: Request | string) =>
      cache.delete(typeof key === 'string' ? key : key.url),
  }
  const api = runInNewContext(
    source +
      '\n;({saveListedPage,networkFirst,isSaveablePage,completePhotos,usableCopy,saveStay})',
    {
      self: {
        location: { origin },
        importScripts: () => {},
        addEventListener: () => {},
      },
      caches: { open: async () => local },
      Date: class extends Date {
        static override now() {
          return now
        }
      },
      URL,
      Headers,
      Response,
      clearTimeout,
      setTimeout,
      AbortSignal,
      fetch: async (key: string | URL) => {
        if (String(key) === guide + '?lang=en')
          return reply('<head></head>Directions', server.until, server.id)
        if (String(key) === origin + '/s/Token-9/guides/kitchen?lang=en')
          return reply('<head></head>Kitchen', server.until)
        server.images++
        if (server.timeout) throw Error('Timed out')
        if (server.down) return new Response(null, { status: 503 })
        if (String(key) === picture(server.id))
          return reply('image', server.until)
        throw Error('Unexpected request')
      },
    },
  ) as {
    saveStay: (
      stayPath: string,
      paths: string[],
      lang: string,
    ) => Promise<boolean>
    saveListedPage: (
      path: string,
      lang: string,
      refresh: boolean,
    ) => Promise<string>
    networkFirst: (network: Promise<Response>, key: string) => Promise<Response>
    isSaveablePage: (url: URL) => boolean
    completePhotos: (key: string, download: boolean) => Promise<boolean>
    usableCopy: (
      cache: typeof local,
      key: string,
    ) => Promise<Response | undefined>
  }
  const refresh = () => api.saveListedPage(path, 'en', true)
  const offline = async () =>
    (await api.networkFirst(Promise.reject(Error('offline')), guide)).text()
  return {
    api,
    cache,
    local,
    server,
    refresh,
    offline,
    advance: (ms: number) => {
      now += ms
    },
  }
}

test('mixed-case or encoded route names cannot masquerade as ordinary pages, even in older caches', async () => {
  const { api, local, cache, server } = phone()
  expect(api.isSaveablePage(new URL(guide))).toBe(true)
  for (const key of [
    guide.replace('guides', 'GUIDES'),
    guide + '/',
    picture(server.id).replace('photos', 'pHoTos'),
    guide.replace('guides', '%67uides'),
  ]) {
    expect(api.isSaveablePage(new URL(key))).toBe(false)
    cache.set(key, reply('expired', 1, server.id))
    expect(await api.usableCopy(local, key)).toBeUndefined()
    expect(cache.has(key)).toBe(false)
  }
})

test('incomplete initial and interrupted refresh saves keep the directions without promising a complete offline copy', async () => {
  const { refresh, offline, server, cache, api } = phone()
  server.down = true
  expect(await refresh()).toBe('partial')
  expect(await offline()).toContain('content="incomplete"')
  server.down = false
  expect(await refresh()).toBe('kept')
  expect(await offline()).toContain('name="saved-copy" content="1"')
  const old = picture(server.id)
  server.id = crypto.randomUUID()
  server.down = true
  expect(await refresh()).toBe('partial')
  expect(await api.completePhotos(guide, false)).toBe(false)
  expect(cache.has(old)).toBe(false)
  const html = await offline()
  expect(html).toContain('Directions')
  expect(html).toContain('content="incomplete"')
  server.down = false
  expect(await refresh()).toBe('kept')
  expect(await offline()).toContain('name="saved-copy" content="1"')
})

test('an extension must refresh photos through the new checkout before confirming the guide', async () => {
  const { refresh, server, api, advance } = phone()
  expect(await refresh()).toBe('kept')
  expect(await refresh()).toBe('kept')
  expect(server.images).toBe(1)
  server.until += 60_000
  server.down = true
  expect(await refresh()).toBe('partial')
  expect(await api.completePhotos(guide, false)).toBe(false)
  server.down = false
  expect(await refresh()).toBe('kept')
  expect(server.images).toBe(3)
  advance(61_000)
  expect(await api.completePhotos(guide, false)).toBe(true)
  advance(60_000)
  expect(await api.completePhotos(guide, false)).toBe(false)
})

test.each(['down', 'timeout'] as const)(
  'a photo failure (%s) does not stop the next guide from being saved',
  async (failure) => {
    const { api, cache, server } = phone()
    const next = '/s/Token-9/guides/kitchen'
    const save = () => api.saveStay('/s/Token-9', [path, next], 'en')
    server[failure] = true
    expect(await save()).toBe(false)
    expect(
      await cache
        .get(origin + next)
        ?.clone()
        .text(),
    ).toContain('Kitchen')
    server[failure] = false
    expect(await save()).toBe(true)
  },
)
