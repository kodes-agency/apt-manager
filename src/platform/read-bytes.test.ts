import { test, expect } from 'vitest'
import { readBytes } from './read-bytes'

test('the body limit counts streamed bytes even when no length is given or a shorter length is claimed', async () => {
  expect(await readBytes(new Response(Uint8Array.of(1, 2)), 2)).toEqual(
    Uint8Array.of(1, 2),
  )
  expect(await readBytes(new Response(null), 20)).toBeNull()
  expect(
    await readBytes(
      new Response(Uint8Array.of(2), { headers: { 'content-length': '80' } }),
      4,
    ),
  ).toBeNull()
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      ctrl.enqueue(Uint8Array.of(1, 2))
    },
    cancel() {
      cancelled = true
    },
  })
  expect(
    await readBytes(
      new Response(stream, { headers: { 'content-length': '1' } }),
      3,
    ),
  ).toBeNull()
  expect(cancelled).toBe(true)
})
