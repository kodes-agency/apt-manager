import { describe, expect, test } from 'vitest'
import { pathMatches, shapeMatches } from './exchange'
import { createReplay } from './replay-fetch'
import type { Exchange } from './exchange'

const exchange = (request: Exchange['request'], status = 200): Exchange => ({
  meta: { source: 'handwritten', recordedAt: null },
  request,
  response: { status, body: { ok: true } },
})

describe('shapeMatches', () => {
  test('compares keys and kinds of values, not the values', () => {
    expect(shapeMatches({ a: 1, b: 'x' }, { a: 5, b: 'y' })).toBe(true)
    expect(shapeMatches({ a: 1 }, { a: 1, b: 'y' })).toBe(false)
    expect(shapeMatches({ a: '1' }, { a: 1 })).toBe(false)
    expect(shapeMatches({ a: null }, { a: 1 })).toBe(false)
  })

  test('checks every array element against the first recorded one', () => {
    expect(shapeMatches([{ id: 1 }, { id: 2 }], [{ id: 9 }])).toBe(true)
    expect(shapeMatches([{ id: 1 }, { name: 'x' }], [{ id: 9 }])).toBe(false)
    expect(shapeMatches({}, [])).toBe(false)
  })
})

describe('pathMatches', () => {
  test('a redacted segment stands for any text of that segment only', () => {
    expect(
      pathMatches('/bot123:abc/sendMessage', '/bot<redacted>/sendMessage'),
    ).toBe(true)
    expect(
      pathMatches('/bot1/2/sendMessage', '/bot<redacted>/sendMessage'),
    ).toBe(false)
    expect(pathMatches('/v1.1/devices', '/v1.1/devices')).toBe(true)
    expect(pathMatches('/v1x1/devices', '/v1.1/devices')).toBe(false)
  })
})

describe('createReplay', () => {
  const recorded = exchange({
    method: 'POST',
    path: '/things',
    query: { a: ['1'] },
    body: { id: 1, tags: ['x'] },
  })

  test('answers from the exchange and repeats the last reply', async () => {
    const replay = createReplay([
      { method: 'POST', path: '/things', replies: [recorded, 'network_error'] },
    ])
    const url = 'https://v.test/things?a=2'
    const init = {
      method: 'POST',
      body: JSON.stringify({ id: 7, tags: ['y'] }),
    }

    const first = await replay.fetchImpl(url, init)
    await expect(replay.fetchImpl(url, init)).rejects.toThrow('fetch failed')
    await expect(replay.fetchImpl(url, init)).rejects.toThrow('fetch failed')

    expect(await first.json()).toEqual({ ok: true })
    expect(replay.problems()).toEqual([])
    expect(replay.requests()).toHaveLength(3)
  })

  test('flags a request that differs from its recording', async () => {
    const replay = createReplay([
      { method: 'POST', path: '/things', replies: [recorded] },
    ])

    await replay.fetchImpl('https://v.test/things?b=1', {
      method: 'POST',
      body: JSON.stringify({ id: 'seven' }),
    })

    expect(replay.problems()).toEqual([
      'query names b differ',
      'body shape differs from the recording of /things',
    ])
  })

  test('flags a request no route answers and fails the call', async () => {
    const replay = createReplay([])

    await expect(replay.fetchImpl('https://v.test/other')).rejects.toThrow(
      'no route',
    )
    expect(replay.problems()).toEqual(['no route for GET /other'])
  })

  test('does not compare a reply that stands in for any call', async () => {
    const replay = createReplay([
      { method: 'GET', path: '/x', verify: false, replies: [recorded] },
    ])

    await replay.fetchImpl('https://v.test/x')

    expect(replay.problems()).toEqual([])
  })
})
