import { createHash } from 'node:crypto'
import { AwsClient } from 'aws4fetch'
import type { GuidePhotos, PhotoResult } from '#/modules/media'
import { MAX_PHOTO_BYTES, isPhotoKey } from '#/modules/media'
import { readBytes } from '#/platform/read-bytes'
import { err, ok } from '#/shared/result'
import { prepare, thumbnail } from './prepare'

// Only sign requests to Railway. An Amsterdam bucket exposes "ams" as a
// service reference and "auto" in its S3 credentials.
export function isRailwayBucket(
  bucket: string,
  endpoint: string,
  region: string,
) {
  return (
    /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) &&
    (endpoint === 'https://t3.storageapi.dev' ||
      endpoint === 'https://t3.storageapi.dev/') &&
    (region === 'auto' || region === 'ams')
  )
}

export interface GuideBucketConfig {
  readonly endpoint: string
  readonly region: string
  readonly bucket: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
}

function webp(bytes: Uint8Array) {
  return (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
}

/** Only server-to-bucket requests are signed. Never hand a bucket URL to a browser. */
export function createGuidePhotos(
  config: GuideBucketConfig,
  send: typeof fetch = fetch,
): GuidePhotos {
  const { endpoint, bucket, accessKeyId, secretAccessKey, region } = config
  const signer = new AwsClient({
    accessKeyId,
    secretAccessKey,
    // Use the S3 credential scope for both supported configuration formats.
    region: 'auto',
    service: 's3',
    retries: 0,
  })
  async function request(
    method: 'GET' | 'PUT' | 'DELETE',
    key: string,
    bytes?: Uint8Array,
  ): Promise<PhotoResult<Response>> {
    if (!isPhotoKey(key)) return err('invalid')
    if (!isRailwayBucket(bucket, endpoint, region)) return err('unavailable')
    try {
      const url = `https://${bucket}.${new URL(endpoint).hostname}/${key}`
      const headers = new Headers()
      headers.set(
        'x-amz-content-sha256',
        createHash('sha256')
          .update(bytes ?? '')
          .digest('hex'),
      )
      if (bytes) {
        headers.set('content-type', 'image/webp')
        headers.set('cache-control', 'private, no-store')
      }
      const signed = await signer.sign(url, {
        method,
        headers,
        ...(bytes ? { body: new Uint8Array(bytes) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(7000),
      })
      const response = await send(signed)
      if (method !== 'GET' || !response.ok)
        await response.body?.cancel().catch(() => undefined)
      if (response.status === 404 && method === 'GET') return err('missing')
      if (!response.ok && !(response.status === 404 && method === 'DELETE'))
        return err('unavailable')
      return ok(response)
    } catch {
      return err('unavailable')
    }
  }
  return {
    prepare,
    thumbnail,
    async put(key, bytes) {
      if (!bytes.length || bytes.length > MAX_PHOTO_BYTES || !webp(bytes))
        return err('invalid')
      const result = await request('PUT', key, bytes)
      return result.ok ? ok(undefined) : result
    },
    async get(key) {
      const result = await request('GET', key)
      if (!result.ok) return result
      const response = result.value
      if (response.headers.get('content-type') !== 'image/webp') {
        await response.body?.cancel().catch(() => undefined)
        return err('unavailable')
      }
      const bytes = await readBytes(response, MAX_PHOTO_BYTES)
      return bytes && webp(bytes) ? ok(bytes) : err('unavailable')
    },
    async remove(key) {
      const result = await request('DELETE', key)
      return result.ok ? ok(undefined) : result
    },
  }
}
