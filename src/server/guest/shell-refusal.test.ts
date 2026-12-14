import { describe, expect, test } from 'vitest'
import { shellRefusalFor } from './shell-refusal'

describe('the answer the guest layout gives a refused link', () => {
  test('a dead link is 404, with no retry hint', () => {
    expect(shellRefusalFor('unavailable')).toEqual({
      status: 404,
      retryAfterSeconds: null,
    })
  })

  test('a blocked address is 429 with the length of the block, so the saved door-code page stays on the phone', () => {
    expect(shellRefusalFor('rate_limited')).toEqual({
      status: 429,
      retryAfterSeconds: 900,
    })
  })
})
