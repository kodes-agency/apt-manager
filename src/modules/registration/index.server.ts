// The server door of the registration module: the queries on `registration` and `registration_batch`. Server code
// only; Start refuses a `*.server.*` file in the browser build.
export {
  applyRegistrationPlan,
  clearRowHashesOfPurgedStays,
  createExportBatch,
  discardBatch,
  hasReportedRegistrations,
  listBatchHistory,
  listBatchRegistrations,
  listOpenBatches,
  listPendingRegistrations,
  listStayRegistrations,
  markBatchSubmitted,
  markDoneInPortal,
  reopenSubmittedBatch,
  purgeRowHashes,
  registeredGuestIds,
  registrationStayId,
  setEstiRegistrationId,
} from './repo'
export type {
  BatchError,
  DoneInPortalError,
  EstiIdError,
  RegistrationBatchRecord,
  RegistrationRecord,
} from './repo'
