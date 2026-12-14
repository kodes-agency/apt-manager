import { describe, expect, test } from 'vitest'
import { createSerialQueue } from './serial-queue'

/** A job the test finishes by hand, so the order of starts and ends is exact. */
function manualJob(log: string[], name: string) {
  let finish: (value: string) => void = () => undefined
  let fail: (reason: Error) => void = () => undefined
  const job = () => {
    log.push(`start ${name}`)
    return new Promise<string>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
  }
  return {
    job,
    finish: (value = name) => finish(value),
    fail: (message: string) => fail(new Error(message)),
  }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('serial queue', () => {
  test('starts the first job at once', async () => {
    const log: string[] = []
    const queue = createSerialQueue()
    const a = manualJob(log, 'a')
    const done = queue.enqueue(a.job)
    await tick()
    expect(log).toEqual(['start a'])
    a.finish()
    await expect(done).resolves.toBe('a')
  })

  test('starts a job only after the one before it has finished', async () => {
    const log: string[] = []
    const queue = createSerialQueue()
    const a = manualJob(log, 'a')
    const b = manualJob(log, 'b')
    const first = queue.enqueue(a.job)
    const second = queue.enqueue(b.job)
    await tick()
    expect(log).toEqual(['start a'])
    a.finish()
    await first
    await tick()
    expect(log).toEqual(['start a', 'start b'])
    b.finish()
    await expect(second).resolves.toBe('b')
  })

  test('keeps the order the jobs were added in, however long each takes', async () => {
    const log: string[] = []
    const queue = createSerialQueue()
    const jobs = ['a', 'b', 'c'].map((name) => manualJob(log, name))
    const results = jobs.map((entry) => queue.enqueue(entry.job))
    for (const entry of jobs) {
      await tick()
      entry.finish()
    }
    await expect(Promise.all(results)).resolves.toEqual(['a', 'b', 'c'])
    expect(log).toEqual(['start a', 'start b', 'start c'])
  })

  test('a failed job rejects its own promise and the next job still runs', async () => {
    const log: string[] = []
    const queue = createSerialQueue()
    const a = manualJob(log, 'a')
    const b = manualJob(log, 'b')
    const first = queue.enqueue(a.job)
    const second = queue.enqueue(b.job)
    // Attach the handler before the failure, so the rejection is never unhandled.
    const failure = expect(first).rejects.toThrow('no connection')
    await tick()
    a.fail('no connection')
    await failure
    await tick()
    expect(log).toEqual(['start a', 'start b'])
    b.finish()
    await expect(second).resolves.toBe('b')
  })

  test('a job added after the line has emptied starts at once', async () => {
    const queue = createSerialQueue()
    await queue.enqueue(() => Promise.resolve(1))
    await expect(queue.enqueue(() => Promise.resolve(2))).resolves.toBe(2)
  })

  test('a job added after a failure starts at once', async () => {
    const queue = createSerialQueue()
    await expect(
      queue.enqueue(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom')
    await expect(queue.enqueue(() => Promise.resolve('fine'))).resolves.toBe(
      'fine',
    )
  })
})
