import { createFileRoute } from '@tanstack/react-router'
import { isAllowedAuthRequest } from '#/platform/auth/http-allowlist'
import { getAuth } from '#/platform/auth/server'

const NOT_FOUND_STATUS = 404

function handle({
  request,
}: {
  request: Request
}): Promise<Response> | Response {
  if (!isAllowedAuthRequest(new URL(request.url).pathname)) {
    return new Response('Not Found', { status: NOT_FOUND_STATUS })
  }
  return getAuth().handler(request)
}

export const Route = createFileRoute('/api/auth/$')({
  server: { handlers: { GET: handle, POST: handle } },
})
