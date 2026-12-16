/** Bound streamed bodies even with missing or misleading Content-Length. */
export async function readBytes(
  message: Request | Response,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!message.body) return null
  const reader = message.body.getReader()
  try {
    if (Number(message.headers.get('content-length')) > max) return null
    let size = 0
    let buffer = new Uint8Array(0)
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return buffer.slice(0, size)
      const end = size + value.byteLength
      if (end > max) return null
      if (end > buffer.byteLength) {
        const grown = new Uint8Array(
          Math.min(max, Math.max(end, buffer.byteLength * 2, 4096)),
        )
        grown.set(buffer)
        buffer = grown
      }
      buffer.set(value, size)
      size = end
    }
  } catch {
    return null
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
