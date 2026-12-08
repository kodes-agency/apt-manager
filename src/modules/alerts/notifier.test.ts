// Tests for turning a stored alert into the message a Notifier sends.
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import { toNotifyMessage } from './notifier'

const ORIGIN = 'https://app.example.com'
const ADMIN_URL = `${ORIGIN}/admin/stays/${newId()}`
const SOURCE = {
  title: 'T',
  body: `Stay 1ngvtp (A10).\n${ADMIN_URL}`,
  severity: 'normal',
} as const

describe('toNotifyMessage', () => {
  test('carries title, body as text and the severity as urgency', () => {
    expect(
      toNotifyMessage({ title: 'T', body: 'B', severity: 'urgent' }),
    ).toEqual({
      title: 'T',
      text: 'B',
      urgency: 'urgent',
    })
  })

  test('takes the admin button from the last line of the body when it is a valid admin link', () => {
    const message = toNotifyMessage(SOURCE, { adminOrigin: ORIGIN })
    expect(message.adminUrl).toBe(ADMIN_URL)
    expect(message.urgency).toBe('normal')
  })

  test('has no button without an admin origin', () => {
    expect(toNotifyMessage(SOURCE).adminUrl).toBeUndefined()
  })

  test.each([
    ['another origin', `x\nhttps://evil.example.org/admin`],
    ['a query on the link', `x\n${ORIGIN}/admin?t=abc`],
    ['a guest page', `x\n${ORIGIN}/s/abc`],
    ['a last line that is not a link', 'x\nPIN 493817'],
    ['a body with no link', 'x'],
  ])('puts no button on a message whose body has %s', (_label, body) => {
    const message = toNotifyMessage(
      { ...SOURCE, body },
      { adminOrigin: ORIGIN },
    )
    expect(message).not.toHaveProperty('adminUrl')
  })

  test('passes an idempotency key through', () => {
    const message = toNotifyMessage(SOURCE, { idempotencyKey: 'a1:email:2' })
    expect(message.idempotencyKey).toBe('a1:email:2')
  })

  test('leaves the key out when none is given', () => {
    expect(toNotifyMessage(SOURCE)).not.toHaveProperty('idempotencyKey')
  })
})
