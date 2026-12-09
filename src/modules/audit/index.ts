// The pure door of the audit module: the action catalogue and the closed lists that audit details are checked
// against. These import no Drizzle and no repo; recording, listing and purging rows is behind index.server.ts. Not
// yet safe in the browser, though: the transitional block below re-exports the server names the settings repo still
// takes from here, so loading this door loads the repo until that block goes.
export type { AuditActor, AuditDetails } from './model/actions'
export { AUDIT_SETTING_KEYS, GUEST_FIELDS } from './model/code-lists'

// Server-only names still re-exported here because files that cannot change yet import them from this door:
// src/modules/settings/repo.ts and src/modules/settings/repo.db.test.ts. They make this door load the repo, so
// delete this block once those files import from './index.server'.
export { listAudit, recordAudit } from './index.server'
export type { AuditDb } from './index.server'
