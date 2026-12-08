// The input checks of the ЕСТИ server functions that take row ids from the page. A junk id is a validation error
// (400) here, not a database error (500) later.
import { z } from 'zod'

/** Room for spaces around a 64-character ЕСТИ id; the flow trims and checks it. */
const MAX_ESTI_ID_INPUT = 100

const rowId = z.uuid()

export const correctionDoneInput = z.object({
  stayId: rowId,
  registrationId: rowId,
})

export const setEstiIdInput = z.object({
  registrationId: rowId,
  value: z.string().max(MAX_ESTI_ID_INPUT),
})
