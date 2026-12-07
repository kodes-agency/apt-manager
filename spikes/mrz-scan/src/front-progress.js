// Pure rules for the front step (no DOM): when the front has given what it can, and which date of issue to show when
// both the code-line side and the front were read for one.

/**
 * `extraIssueFrames`: front frames still read for a date of issue after the names, when the back did not verify one.
 * `skipAfterMs`: when the guest is offered to skip the front. `pageNamesMs`: how long a Bulgarian passport page is
 * read for its Cyrillic names before moving on with what was found.
 */
export const FRONT_LIMITS = Object.freeze({ extraIssueFrames: 3, skipAfterMs: 12000, pageNamesMs: 15000 })

/**
 * @typedef {import('./issue-date.js').IssueDate} IssueDate
 * @typedef {{ issue: IssueDate, outcome: import('./issue-reader.js').IssueOutcome }} BackIssue a readIssueDate result
 * @typedef {{ date: string, status: string, warnings: string[], source: 'back' | 'front' | 'none' }} ShownIssue
 */

/**
 * Has the front given what it can? Cyrillic names finish it once verified; a Latin front (which only proves the guest
 * holds the same card) also waits a few frames for a date of issue while one is still needed.
 * @param {{ script: 'cyrillic' | 'latin', nameStatus: string, issueNeeded: boolean, frontIssue: string,
 *   framesSinceNames: number }} progress
 * @returns {boolean}
 */
export function frontComplete({ script, nameStatus, issueNeeded, frontIssue, framesSinceNames }) {
  if (nameStatus !== 'verified') return false
  if (script === 'cyrillic' || !issueNeeded) return true
  return frontIssue === 'verified' || framesSinceNames >= FRONT_LIMITS.extraIssueFrames
}

/**
 * The date of issue to show: a verified one (the back's first), else any date found (the back's first), else nothing,
 * with the back's outcome (such as a timeout) as the status.
 * @param {BackIssue | null} back
 * @param {IssueDate | null} front
 * @returns {ShownIssue}
 */
export function combineIssue(back, front) {
  const fromBack = () => ({ date: back.issue.date, status: back.outcome, warnings: back.issue.warnings, source: 'back' })
  const fromFront = () => ({ date: front.date, status: front.status, warnings: front.warnings, source: 'front' })
  if (back && back.outcome === 'verified') return fromBack()
  if (front && front.status === 'verified') return fromFront()
  if (back && back.issue.date) return fromBack()
  if (front && front.date) return fromFront()
  return { date: '', status: back ? back.outcome : 'none', warnings: back ? back.issue.warnings : [], source: 'none' }
}
