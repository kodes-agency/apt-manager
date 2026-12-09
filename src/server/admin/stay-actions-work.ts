// The owner's actions on the stay page live in one work file per concern: stay-times-work.ts (did not arrive, left
// early, agreed times), stay-access-work.ts (release, door codes, code sent by hand), stay-link-work.ts (resend and
// replace the link), stay-guest-work.ts (enter, edit and erase guests) and stay-alert-work.ts (acknowledge, resolve).
// They share action-result.ts.
//
// The stay pages still import the answer type from here; once they import it from action-result.ts, delete this file.
export type { ActionResult } from './action-result'
