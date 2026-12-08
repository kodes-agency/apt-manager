// The port the ЕСТИ export flow talks to: it hands over a batch and gets back a file. The CSV writer implements it
// now; a RegiX channel with a receipt result can be added later (docs/architecture.md section 5).
import type { Result } from '#/shared/result'
import type { EstiRow } from './model/types'

export interface RegistrationBatchInput {
  readonly batchId: string
  readonly placeUin: string
  /** A10 or A11; only used to name the file. */
  readonly apartmentCode: string
  readonly generatedAt: Date
  /** One place, NEW rows first (see `buildExportBatches`). */
  readonly rows: readonly EstiRow[]
}

export interface DeliveredFile {
  readonly filename: string
  readonly body: string
}

export type ChannelErrorKind =
  'empty_batch' | 'place_mismatch' | 'invalid_batch'

/** `detail` never holds a guest's data: it ends up in logs. */
export interface ChannelError {
  readonly kind: ChannelErrorKind
  readonly detail: string
}

export interface RegistrationChannel {
  readonly mode: 'manual_file'
  deliver: (
    batch: RegistrationBatchInput,
  ) => Promise<Result<DeliveredFile, ChannelError>>
}
