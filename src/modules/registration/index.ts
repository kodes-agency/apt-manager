// The pure door of the registration module (ЕСТИ): planning the rows, building the batches, the row hash, the CSV
// formula guard and the RegistrationChannel port. No Drizzle, no repo; the queries on `registration` and
// `registration_batch` are behind index.server.ts. The row hash uses node:crypto, so this door is for server code
// and tests, not for pages.
export { planRegistrationRows } from './model/plan-rows'
export type { ExportableRow, PlanBlocker } from './model/plan-rows'
export { buildExportBatches } from './model/batches'
export type {
  ActionCounts,
  ExportBatch,
  ExportCandidate,
} from './model/batches'
export { isRowHashCurrent } from './model/row-hash'
export type { HashKey } from './model/row-hash'
export { looksLikeFormula } from './model/formula-guard'
export { parseEstiRegistrationId } from './model/esti-registration-id'
export type {
  EstiRow,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RegistrationAction,
  RowSnapshot,
} from './model/types'
export type {
  ChannelError,
  ChannelErrorKind,
  DeliveredFile,
  RegistrationBatchInput,
  RegistrationChannel,
} from './channel'
