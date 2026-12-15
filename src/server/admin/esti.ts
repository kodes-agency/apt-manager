// The server functions of the ЕСТИ page (see esti-work.ts).
//
// The CSV download is a POST server function that returns the file text; the page saves it as a download. Why not
// a server route: the export changes data (it writes the batch and marks rows exported), so it must be a POST with
// the same checks as every other owner action (adminAuth, and the CSRF check src/start.ts runs on every server
// function), and a refusal ("nothing to export", a channel refusal) comes back as a plain answer the page can show,
// not a navigation to an error page. The file is built once, returned once and never stored. The CSV text is saved
// from the page with a Blob and an anchor `download`: that is not a fetch or a navigation the CSP governs, so the
// policy needs no new source. The answer carries `Cache-Control: no-store`.
import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  correctionDoneInput,
  portalConfirmationInput,
  setEstiIdInput,
} from './esti-inputs'
import {
  changePortalConfirmationForOwner,
  correctionDoneForOwner,
  discardForOwner,
  estiIdForOwner,
  exportForOwner,
  loadEstiPage,
  markSubmittedForOwner,
  undoSubmittedForOwner,
  registeredByHandForOwner,
} from './esti-work'

const MAX_ID_LENGTH = 64
const id = z.string().max(MAX_ID_LENGTH)

function ownerDeps() {
  return { services: getServices() }
}

// Plans on load (it writes registration rows), so the route is never preloaded on hover (`preload: false`).
export const getEstiPage = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadEstiPage(ownerDeps()))

export const exportEstiFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ apartmentId: id }))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store')
    return exportForOwner(ownerDeps(), data.apartmentId)
  })

export const markBatchSubmittedFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ batchId: id }))
  .handler(({ data }) => markSubmittedForOwner(getServices(), data.batchId))

export const undoSubmittedFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ batchId: z.uuid() }))
  .handler(({ data }) => undoSubmittedForOwner(getServices(), data.batchId))

export const registeredByHandFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(correctionDoneInput)
  .handler(({ data }) => registeredByHandForOwner(ownerDeps(), data))

export const changePortalConfirmationFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(portalConfirmationInput)
  .handler(({ data }) => changePortalConfirmationForOwner(ownerDeps(), data))

export const discardBatchFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ batchId: id }))
  .handler(({ data }) => discardForOwner(getServices(), data.batchId))

export const correctionDoneFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(correctionDoneInput)
  .handler(({ data }) => correctionDoneForOwner(ownerDeps(), data))

/** The id ЕСТИ shows for one exported row; an empty value clears it. Audited without the id. */
export const setEstiIdFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(setEstiIdInput)
  .handler(({ data }) =>
    estiIdForOwner(getServices(), data.registrationId, data.value),
  )
