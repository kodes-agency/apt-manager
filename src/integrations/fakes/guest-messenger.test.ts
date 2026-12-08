import { describe, expect, test } from 'vitest'
import { createFakeGuestMessenger } from './guest-messenger'

const MESSAGE = { bookingId: 81234567, text: 'Door: 482915' }

describe('createFakeGuestMessenger', () => {
  test('records each delivered message', async () => {
    const messenger = createFakeGuestMessenger()

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok).toBe(true)
    expect(messenger.sent).toEqual([MESSAGE])
    expect(messenger.attempts).toBe(1)
  })

  test('a queued failure fails one attempt, then sends again', async () => {
    const messenger = createFakeGuestMessenger()
    messenger.failNext({ kind: 'network', detail: 'fake network down' })

    const first = await messenger.sendGuestMessage(MESSAGE)
    const second = await messenger.sendGuestMessage(MESSAGE)

    expect(first).toEqual({
      ok: false,
      error: { kind: 'network', detail: 'fake network down' },
    })
    expect(second.ok).toBe(true)
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.attempts).toBe(2)
  })

  test('failAlways fails every attempt until succeedAgain', async () => {
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'rejected', detail: 'fake refusal' })

    const failed = await messenger.sendGuestMessage(MESSAGE)
    messenger.succeedAgain()
    const sent = await messenger.sendGuestMessage(MESSAGE)

    expect(failed.ok).toBe(false)
    expect(sent.ok).toBe(true)
  })

  test('the sent list a test holds does not change with later sends', async () => {
    const messenger = createFakeGuestMessenger()
    await messenger.sendGuestMessage(MESSAGE)
    const snapshot = messenger.sent

    await messenger.sendGuestMessage(MESSAGE)

    expect(snapshot).toHaveLength(1)
  })
})
