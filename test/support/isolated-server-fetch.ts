// Preload only in the throwaway server. The child process has its own timers and fetch.
import { fakePushTransport } from '../../src/integrations/fakes/owner-push.ts'

const local = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    return local(input, init)
  return fakePushTransport(input, init)
}
