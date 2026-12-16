import { describe, expect, test } from 'vitest'
import { newId } from './ids'
import { ownerReturnPath } from './owner-links'

describe('where the owner may go after sign-in', () => {
  test.each([
    '/admin/alerts',
    '/admin/problems',
    '/admin/settings',
    '/admin/security',
    '/admin/notifications',
    '/admin/activity',
    `/admin/stays/${newId()}`,
  ])('can open %s', (path) => {
    expect(ownerReturnPath(path)).toBe(path)
  })
  test.each([
    undefined,
    null,
    23,
    {},
    ['/admin/alerts'],
    '/admin',
    '/admin/login',
    '//example.org/admin',
    '/s/example',
    'https://unrelated.example.test/admin',
    '/admin/stays/other',
    '/admin/alerts?url=other',
    '/admin/alerts#other',
    '/admin/%2fsettings',
    '/admin/../api/auth/sign-out',
    '/admin/alerts\n',
    '/admin\\settings',
  ])('discards an unsupported destination %j', (value) => {
    expect(ownerReturnPath(value)).toBeUndefined()
  })
})
