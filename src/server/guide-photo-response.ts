import type { PhotoResult } from '#/modules/media'

export function photoError(status: number, retryAfter?: number | null) {
  return new Response(null, {
    status,
    headers: {
      'cache-control': 'no-store',
      ...(retryAfter ? { 'retry-after': String(retryAfter) } : {}),
    },
  })
}

export function photoResponse(result: PhotoResult<Uint8Array>, until?: number) {
  if (!result.ok) return photoError(result.error === 'missing' ? 404 : 503)
  return new Response(new Uint8Array(result.value), {
    headers: {
      'content-type': 'image/webp',
      'content-length': String(result.value.byteLength),
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'cache-control': until === undefined ? 'no-store' : 'private, no-cache',
      ...(until === undefined ? {} : { 'x-guide-until': String(until) }),
    },
  })
}
