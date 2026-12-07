// Pure date-of-issue loop (no DOM): OCR passes over the area above the MRZ until two crops agree on the issue date,
// within a pass and time budget. OCR and the clock are injected.
import { pickIssueDate } from './issue-date.js'

/**
 * The date model gets `modelReadyMs` to load (a one-time download on the first read, then a quick switch) and is
 * not counted against the passes: their clock starts once it is ready. Then start no pass after `startWithinMs`, run
 * at most `maxPasses`, and give up at `hardStopMs`. The MRZ result is already on screen, so this only bounds how long
 * the "Date of issue" row can stay pending.
 */
export const ISSUE_LIMITS = Object.freeze({ modelReadyMs: 15000, maxPasses: 5, startWithinMs: 4000, hardStopMs: 6000 })

/**
 * @typedef {import('./issue-date.js').DateCandidate} DateCandidate
 * @typedef {import('./issue-date.js').IssueDate} IssueDate
 * @typedef {{ modelReadyMs: number, maxPasses: number, startWithinMs: number, hardStopMs: number }} IssueLimits
 */

/**
 * Run passes in order, keeping the dates each one finds and the crop it read, and stop as soon as the reads give a
 * verified issue date (passes over two different crops agreeing on the one fitting date: passes over the same crop
 * see the same pixels) or when the budget is spent. OCR failures are passed on to the caller.
 * @template P
 * @param {ReadonlyArray<P>} passes
 * @param {{ run: (pass: P) => Promise<ReadonlyArray<DateCandidate>>, now: () => number,
 *   context: { birthDate?: string, expiryDate?: string, today: string, expiryPrinted?: boolean },
 *   cropOf?: (pass: P, index: number) => unknown, startedAt?: number, limits?: IssueLimits }} io `cropOf` names the
 *   crop a pass reads (default: every pass its own); `startedAt` is when the pass budget starts (once the date model
 *   is ready)
 * @returns {Promise<{ issue: Readonly<IssueDate>, passes: number }>}
 */
export async function readIssuePasses(passes, { run, now, context, cropOf = (pass, index) => index, startedAt, limits = ISSUE_LIMITS }) {
  const started = startedAt ?? now()
  let reads = []
  let crops = []
  for (const [index, pass] of passes.slice(0, limits.maxPasses).entries()) {
    if (now() - started >= limits.startWithinMs) break
    crops = [...crops, cropOf(pass, index)]
    reads = [...reads, await run(pass)]
    const issue = pickIssueDate(reads, context, crops)
    if (issue.status === 'verified') return { issue, passes: reads.length }
  }
  return { issue: pickIssueDate(reads, context, crops), passes: reads.length }
}

/**
 * The task's result, or `fallback` when it takes longer than `ms` or fails.
 * @template T
 * @param {Promise<T>} task
 * @param {number} ms
 * @param {T} fallback
 * @returns {Promise<T>}
 */
export function withHardStop(task, ms, fallback) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    task.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      },
    )
  })
}
