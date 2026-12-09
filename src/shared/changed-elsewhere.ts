// What the owner sees when a save was refused because the thing it edits was saved again after the page loaded
// (another tab, or another save). In shared/ because a page may not value-import server code; the server's own
// answers use the same words through COMMON_ERRORS in server/admin/action-result.ts.

/** The typed refusal's name, the same in every owner save that checks what the page loaded. */
export const CHANGED_ELSEWHERE = 'changed_elsewhere'

export const CHANGED_ELSEWHERE_MESSAGE =
  'This was changed in another tab or by another save. Reload to see the latest, then save again.'

/** The same refusal in a form that offers "Load the latest" (it fills the form again from the newest data). */
export const CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE =
  'This was changed in another tab or by another save, so nothing was saved. Load the latest to see it (it replaces what you typed here), then save again.'
