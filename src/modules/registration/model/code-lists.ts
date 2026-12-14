// The fixed code lists of the registration module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

export const REGISTRATION_ACTIONS = ['NEW', 'UPD', 'DEL'] as const
export const REGISTRATION_STATUSES = [
  'pending',
  'exported',
  'submitted',
  'done_in_portal',
  'void',
] as const
// Why a row was voided; the same words plan-lineage.ts uses.
export const REGISTRATION_VOID_REASONS = [
  'values_changed',
  'no_longer_needed',
  'cancellation_undone',
] as const
// Only the CSV for now; the RegiX channel is added with its own migration when it is built.
export const REGISTRATION_BATCH_CHANNELS = ['esti_csv'] as const
