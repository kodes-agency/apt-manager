import { describe, expect, test } from 'vitest'
import { NO_PAUSES, isPaused, pausesOf } from './pauses'

const ON = { doorCodesEnabled: true, guestMessagesEnabled: true }
const OWNER_OFF = { door_codes: false, guest_messages: false }

describe('pausesOf', () => {
  test('nothing is paused while both switches are on and the owner paused nothing', () => {
    expect(pausesOf(ON, OWNER_OFF)).toEqual(NO_PAUSES)
  })

  test('the environment switch and the owner setting each pause on their own, and name themselves', () => {
    const env = pausesOf({ ...ON, doorCodesEnabled: false }, OWNER_OFF)
    const owner = pausesOf(ON, { ...OWNER_OFF, guest_messages: true })

    expect(env).toEqual({ door_codes: ['environment'], guest_messages: [] })
    expect(owner).toEqual({ door_codes: [], guest_messages: ['setting'] })
    expect(isPaused(env, 'door_codes')).toBe(true)
    expect(isPaused(env, 'guest_messages')).toBe(false)
    expect(isPaused(owner, 'guest_messages')).toBe(true)
  })

  test('both at once list the environment first', () => {
    const both = pausesOf(
      { doorCodesEnabled: false, guestMessagesEnabled: false },
      { door_codes: true, guest_messages: true },
    )
    expect(both).toEqual({
      door_codes: ['environment', 'setting'],
      guest_messages: ['environment', 'setting'],
    })
  })
})
