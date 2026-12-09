// The pure door of the audit module: the action catalogue and the closed lists that audit details are checked
// against. Safe in the browser: no Drizzle, no repo. Recording, listing and purging rows is behind index.server.ts.
export type { AuditActor, AuditDetails } from './model/actions'
export { AUDIT_SETTING_KEYS, GUEST_FIELDS } from './model/code-lists'

// Server-only names still re-exported here because files that cannot change yet import them from this door:
// src/modules/settings/repo.ts and src/modules/settings/repo.db.test.ts. They make this door load the repo, so
// delete this block once those files import from './index.server'.
export { listAudit, recordAudit } from './index.server'
export type { AuditDb } from './index.server'
