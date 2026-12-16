// Preload only in the throwaway server. The child process has its own timers and fetch.
import { fakePushTransport } from '../../src/integrations/fakes/owner-push.ts'

// The signed HTTP adapter runs unchanged, with storage local to this process.
const images = new Map<string, Uint8Array<ArrayBuffer>>()
async function fakePhotos(request: Request) {
  const key = request.url
  if (request.method === 'PUT') {
    images.set(key, new Uint8Array(await request.arrayBuffer()))
    return new Response(null, { status: 200 })
  }
  if (request.method === 'DELETE') {
    images.delete(key)
    return new Response(null, { status: 204 })
  }
  const bytes = images.get(key)
  return bytes
    ? new Response(bytes, { headers: { 'content-type': 'image/webp' } })
    : new Response(null, { status: 404 })
}

const local = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    return local(input, init)
  if (url.origin === 'https://guide-test.t3.storageapi.dev')
    return fakePhotos(new Request(input, init))
  return fakePushTransport(input, init)
}
