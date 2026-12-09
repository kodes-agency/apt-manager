// Public face of the registration module: the ЕСТИ row rules, batching and the channel port.
// Other code imports only this file (docs/architecture.md section 6).
export {
  REGISTRATION_ACTIONS,
  REGISTRATION_BATCH_CHANNELS,
  REGISTRATION_STATUSES,
  REGISTRATION_VOID_REASONS,
} from './model/code-lists'
export {
  buildDelContent,
  buildEstiContent,
  buildEstiRow,
} from './model/esti-content'
export type {
  BuiltRow,
  ContentInput,
  DelContentInput,
  ContentIssue,
  ContentIssueKind,
  ContentSettings,
} from './model/esti-content'
export { planRegistrationRows } from './model/plan-rows'
export type {
  BlockerKind,
  ExportableRow,
  PlanBlocker,
  PlanInput,
  PlannedRegistration,
  RegistrationPlan,
} from './model/plan-rows'
export type { VoidReason, Voided } from './model/plan-lineage'
export { buildExportBatches } from './model/batches'
export type {
  ActionCounts,
  BatchSettings,
  CorrectionDue,
  ExportBatch,
  ExportCandidate,
  ExportPlan,
} from './model/batches'
export { hashContent, isRowHashCurrent } from './model/row-hash'
export { looksLikeFormula } from './model/formula-guard'
export { parseEstiRegistrationId } from './model/esti-registration-id'
export type { HashKey } from './model/row-hash'
export {
  CHILD_WITHOUT_DOCUMENT_RULE,
  CORRECTION_ID_SOURCE,
  LEFT_ON_ARRIVAL_DAY_RULE,
  ROOM_MOVE_STRATEGY,
  SAME_DAY_CHECK_OUT_TIME,
  TOURIST_PACKAGE_NO,
} from './model/open-questions'
export type {
  ChildWithoutDocumentRule,
  CorrectionIdSource,
  LeftOnArrivalDayRule,
  RoomMoveStrategy,
} from './model/open-questions'
export type {
  EstiContent,
  EstiRow,
  ExistingRegistration,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RegistrationAction,
  RegistrationStatus,
  RegistrationVoidReason,
  RowSnapshot,
  SnapshotOverrides,
} from './model/types'
export type {
  ChannelError,
  ChannelErrorKind,
  DeliveredFile,
  RegistrationBatchInput,
  RegistrationChannel,
} from './channel'
export {
  applyRegistrationPlan,
  createExportBatch,
  discardBatch,
  hasReportedRegistrations,
  registeredGuestIds,
  listBatchHistory,
  listBatchRegistrations,
  listOpenBatches,
  listPendingRegistrations,
  listStayRegistrations,
  markBatchSubmitted,
  markDoneInPortal,
  purgeRowHashes,
  setEstiRegistrationId,
} from './repo'
export type {
  BatchError,
  DoneInPortalError,
  EstiIdError,
  NewExportBatch,
  RegistrationBatchRecord,
  RegistrationDb,
  RegistrationRecord,
  RowsNotPending,
} from './repo'
