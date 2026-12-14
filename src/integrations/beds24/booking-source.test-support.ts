// Shared set-up of the Beds24 booking source tests (booking-source*.test.ts): a scripted fetch with a queue of replies per
// route. Test support only; nothing in the app imports this file.
import { vi } from 'vitest'
import { tokenReply } from '../../../test/fixtures/beds24/auth'
import { createBeds24BookingSource } from './booking-source'
import type { Beds24Credits } from './booking-source'
import { createMemoryTokenStore } from './token-store'

export const SECRET = 's'.repeat(64)
export const URL_TEXT =
  'https://apt.example.test/s/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
export const QUERY = {
  modifiedSince: new Date('2026-12-07T09:45:00.123Z'),
  departureFrom: '2026-12-06',
}

export type Reply = Response | Error
export type RouteName = 'token' | 'get' | 'post'

export const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

export function routeOf(url: URL, init: RequestInit | undefined): RouteName {
  if (url.pathname.endsWith('/authentication/token')) return 'token'
  return (init?.method ?? 'GET') === 'POST' ? 'post' : 'get'
}

export function setup(
  routes: Partial<Record<RouteName, ReadonlyArray<Reply>>>,
  extra: {
    propertyId?: number
    onCredits?: (c: Beds24Credits) => void | Promise<void>
    http?: { retries?: number; timeoutMs?: number }
    sleep?: (ms: number) => Promise<void>
    writesEnabled?: boolean
  } = {},
) {
  const queues: Record<RouteName, Array<Reply>> = {
    token: [...(routes.token ?? [json(200, tokenReply)])],
    get: [...(routes.get ?? [])],
    post: [...(routes.post ?? [])],
  }
  const fetchImpl = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input))
    const next = queues[routeOf(url, init)].shift()
    if (next === undefined) return Promise.reject(new Error('unexpected call'))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
  const source = createBeds24BookingSource({
    refreshToken: 'R'.repeat(160),
    tokenStore: createMemoryTokenStore(),
    webhookSecret: SECRET,
    fetchImpl,
    sleep: () => Promise.resolve(),
    now: () => new Date('2026-12-08T10:00:00Z'),
    writesEnabled: true,
    ...extra,
  })
  const calls = (name: RouteName) =>
    fetchImpl.mock.calls
      .map(([input, init]) => ({ url: new URL(String(input)), init }))
      .filter(({ url, init }) => routeOf(url, init) === name)
  return { source, fetchImpl, calls }
}

export const tokenOf = (init: RequestInit | undefined) =>
  new Headers(init?.headers).get('token')
