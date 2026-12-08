import { describe, expect, test } from 'vitest'
import type { NotifyError, NotifyMessage } from '#/modules/alerts'
import { createFakeNotifier } from './notifier'

const MESSAGE: NotifyMessage = { title: 'T', text: 'B', urgency: 'urgent' }
const DOWN: NotifyError = { kind: 'network', detail: 'down' }
const LIMITED: NotifyError = { kind: 'rate_limited', detail: 'slow down' }

describe('createFakeNotifier', () => {
  test('takes the channel it is made for', () => {
    expect(createFakeNotifier('telegram').channel).toBe('telegram')
    expect(createFakeNotifier('email').channel).toBe('email')
  })

  test('records every message it delivers, in order', async () => {
    const fake = createFakeNotifier('email')
    const second = { ...MESSAGE, title: 'T2' }

    await fake.send(MESSAGE)
    await fake.send(second)

    expect(fake.sent).toEqual([MESSAGE, second])
  })

  test('returns ok for a delivered message', async () => {
    expect(await createFakeNotifier('email').send(MESSAGE)).toEqual({
      ok: true,
      value: undefined,
    })
  })

  test('fails the scripted attempts in order, then delivers', async () => {
    const fake = createFakeNotifier('telegram', { failures: [DOWN, LIMITED] })

    const results = [
      await fake.send(MESSAGE),
      await fake.send(MESSAGE),
      await fake.send(MESSAGE),
    ]

    expect(results.map((result) => result.ok)).toEqual([false, false, true])
    expect(results[0]).toEqual({ ok: false, error: DOWN })
    expect(results[1]).toEqual({ ok: false, error: LIMITED })
    expect(fake.sent).toEqual([MESSAGE])
  })

  test('counts failed attempts too, without recording them as sent', async () => {
    const fake = createFakeNotifier('telegram', { failures: [DOWN] })

    await fake.send(MESSAGE)
    await fake.send(MESSAGE)

    expect(fake.attempts).toBe(2)
    expect(fake.sent).toHaveLength(1)
  })

  test('failNext queues failures after construction', async () => {
    const fake = createFakeNotifier('email')

    fake.failNext(DOWN)

    expect(await fake.send(MESSAGE)).toEqual({ ok: false, error: DOWN })
    expect((await fake.send(MESSAGE)).ok).toBe(true)
  })

  test('failAlways fails every attempt until succeedAgain', async () => {
    const fake = createFakeNotifier('email')

    fake.failAlways(DOWN)
    const failed = [await fake.send(MESSAGE), await fake.send(MESSAGE)]
    fake.succeedAgain()
    const recovered = await fake.send(MESSAGE)

    expect(failed.every((result) => !result.ok)).toBe(true)
    expect(recovered.ok).toBe(true)
    expect(fake.sent).toHaveLength(1)
  })

  test('hands out a copy of the record, so a test cannot change it', async () => {
    const fake = createFakeNotifier('email')
    await fake.send(MESSAGE)

    const snapshot = fake.sent
    await fake.send(MESSAGE)

    expect(snapshot).toHaveLength(1)
    expect(fake.sent).toHaveLength(2)
  })

  test('two fakes do not share their records', async () => {
    const first = createFakeNotifier('email')
    const second = createFakeNotifier('email')

    await first.send(MESSAGE)

    expect(second.sent).toEqual([])
  })
})
