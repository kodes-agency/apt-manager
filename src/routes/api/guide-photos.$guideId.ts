import { createFileRoute } from '@tanstack/react-router'
import { getServices } from '#/container'
import { saveGuidePhoto, readGuidePhoto } from '#/flows/guide-photos'
import { guideExists } from '#/modules/guides/index.server'
import { MAX_PHOTO_UPLOAD } from '#/modules/media'
import { checkOwnerAccess } from '#/platform/auth/owner-access'
import { getAuth, isSecondFactorRequired } from '#/platform/auth/server'
import { readBytes } from '#/platform/read-bytes'
import { photoError, photoResponse } from '#/server/guide-photo-response'
import { isRowId } from '#/shared/ids'

// Binary bodies avoid server-function serialization and never include the
// phone's original filename. Apply the same owner check as adminAuth before
// reading any bytes. The app-wide CSRF middleware also covers this route.
async function handle({
  request,
  params: { guideId },
}: {
  request: Request
  params: { guideId: string }
}) {
  try {
    const session = await getAuth().api.getSession({ headers: request.headers })
    const access = checkOwnerAccess(session, {
      requireSecondFactor: isSecondFactorRequired(),
    })
    if (!access.ok)
      return photoError(access.reason === 'no_session' ? 401 : 403)
    if (!isRowId(guideId)) return photoError(404)
    const services = getServices()
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams
      const id = params.get('id')
      if (!id || !(await guideExists(services.db, guideId)))
        return photoError(404)
      return photoResponse(
        await readGuidePhoto(
          services,
          guideId,
          id,
          params.get('size') === 'thumbnail',
        ),
      )
    }
    if (request.headers.get('content-type') !== 'image/jpeg')
      return photoError(415)
    const bytes = await readBytes(request, MAX_PHOTO_UPLOAD)
    if (!bytes) {
      const refused = photoError(413)
      // A chunked request can still have an unbounded tail. Once we stop
      // reading that stream the HTTP/1 connection cannot serve another upload.
      if (!request.headers.has('content-length'))
        refused.headers.set('connection', 'close')
      return refused
    }
    const result = await saveGuidePhoto(services, guideId, bytes)
    if (!result.ok) {
      switch (result.error) {
        case 'busy':
          return photoError(429, 2)
        case 'invalid':
          return photoError(422)
        case 'too_large':
          return photoError(413)
        case 'missing':
          return photoError(404)
        case 'unavailable':
          return photoError(503)
      }
    }
    return Response.json(
      { id: result.value },
      { status: 201, headers: { 'cache-control': 'no-store' } },
    )
  } catch {
    return photoError(503)
  }
}
export const Route = createFileRoute('/api/guide-photos/$guideId')({
  server: { handlers: { GET: handle, POST: handle } },
})
