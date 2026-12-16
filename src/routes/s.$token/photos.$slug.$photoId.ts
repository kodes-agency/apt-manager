import { createFileRoute } from '@tanstack/react-router'
import { guestPhotoResponse } from '#/server/guest/guides'

export const Route = createFileRoute('/s/$token/photos/$slug/$photoId')({
  server: { handlers: { GET: ({ params }) => guestPhotoResponse(params) } },
})
