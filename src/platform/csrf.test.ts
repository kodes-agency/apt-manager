import { describe, expect, test } from 'vitest'
import { shouldCheckCsrf } from './csrf'

const check = (
  handlerType: 'serverFn' | 'router',
  method: string,
  pathname: string,
) => shouldCheckCsrf({ handlerType, method, pathname })

describe('shouldCheckCsrf', () => {
  test('checks every server function call, GET included', () => {
    expect(check('serverFn', 'POST', '/_serverFn/abc')).toBe(true)
    expect(check('serverFn', 'GET', '/_serverFn/abc')).toBe(true)
  })

  test('checks unsafe methods on other routes, like the auth API', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(check('router', method, '/api/auth/sign-in/email')).toBe(true)
    }
  })

  test('lets page loads through, so links from the booking chat open', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(check('router', method, '/admin')).toBe(false)
    }
  })

  test('skips webhooks, which prove themselves with a secret header', () => {
    expect(check('router', 'POST', '/webhooks/beds24')).toBe(false)
    expect(check('router', 'POST', '/webhooksX')).toBe(true)
  })
})
