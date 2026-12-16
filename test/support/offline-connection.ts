import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
// The browser reaches the server through a small proxy the test can close: no connection, as in airplane mode.
export async function openConnection(server: { url: string }): Promise<{
  readonly url: string
  readonly cut: () => void
}> {
  const proxy = createServer((incoming, outgoing) => {
    const upstream = request(
      new URL(incoming.url ?? '/', server.url),
      { method: incoming.method, headers: incoming.headers },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers)
        reply.pipe(outgoing)
      },
    )
    upstream.on('error', () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await new Promise<void>((resolve) => proxy.listen(0, 'localhost', resolve))
  const { port } = proxy.address() as AddressInfo
  return {
    url: `http://localhost:${port}`,
    cut: () => {
      proxy.close()
      proxy.closeAllConnections()
    },
  }
}
