// The owner's words for each way an ЕСТИ action can be refused. Each map is typed by the reasons the flow returns
// (read off the server function's answer), so a new reason fails to compile here until it has its words, instead of
// reaching the owner as a generic line.
import type {
  correctionDoneFn,
  discardBatchFn,
  markBatchSubmittedFn,
  setEstiIdFn,
} from '#/server/admin/esti'

/** Every ЕСТИ action answers this when another registration write held the lock for 5 s (decision 148). */
export const ESTI_BUSY =
  'Busy with another ЕСТИ change. Nothing was changed: try again in a moment.'

type RefusalOf<TFn extends (...args: never[]) => unknown> =
  Awaited<ReturnType<TFn>> extends infer TAnswer
    ? TAnswer extends { readonly ok: false; readonly reason: infer TReason }
      ? TReason
      : never
    : never

export const BATCH_REFUSALS = {
  busy: ESTI_BUSY,
  not_submitted: 'This batch is already open.',
  already_submitted: 'This batch was already marked submitted.',
  discarded: 'This batch was already discarded.',
  not_found: 'This batch no longer exists.',
} as const satisfies Record<
  RefusalOf<typeof markBatchSubmittedFn> | RefusalOf<typeof discardBatchFn>,
  string
>

export const CORRECTION_REFUSALS = {
  busy: ESTI_BUSY,
  out_of_date:
    'The stay changed since this list was made. The list is updated: check the new row.',
  not_found: 'This registration no longer exists.',
  not_a_pending_registration:
    'This guest is no longer waiting for registration.',
  not_a_pending_correction: 'This correction was already done.',
} as const satisfies Record<RefusalOf<typeof correctionDoneFn>, string>

export const ESTI_ID_REFUSALS = {
  busy: ESTI_BUSY,
  invalid:
    'Use the id as ЕСТИ shows it: letters, digits and . _ / - only, starting with a letter or digit.',
  not_found: 'This row no longer exists.',
  not_reported: 'This row was put back to waiting, so it has no ЕСТИ id.',
  stay_purged:
    "This stay's guest data was deleted at the end of its retention, so the row keeps no ЕСТИ id.",
} as const satisfies Record<RefusalOf<typeof setEstiIdFn>, string>
