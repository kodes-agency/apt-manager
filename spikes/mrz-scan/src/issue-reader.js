// Reads the printed date of issue of a document whose MRZ has read: crop the levelled area above the code lines,
// OCR it with the English model (a few passes, until two crops agree), keep only the dates, and check them against
// the MRZ expiry. Browser-only; runs after the MRZ result is on screen.
import { cropBand, prepareBand } from './image.js'
import { pickIssueDate } from './issue-date.js'
import { ISSUE_LIMITS, readIssuePasses, withHardStop } from './issue-loop.js'
import { ISSUE_PASSES, WHOLE_PHOTO_PASSES, cropKeyOf, ocrCharHeight, regionAboveMrz } from './issue-region.js'
import { prepareDateModel, readDates, restoreMrzModel } from './ocr.js'

/**
 * How the read ended: a verdict of pickIssueDate, or 'timeout' / 'error' (shown as not found).
 * @typedef {'verified' | 'unverified' | 'none' | 'timeout' | 'error'} IssueOutcome
 */

/** The region above the located band, or null when the MRZ came from a fixed band of the photo. */
function regionOf({ placement, format }) {
  return placement ? regionAboveMrz(placement.band, { format, rotate180: placement.rotate180 }) : null
}

/**
 * OCR-ready crop for each pass: above the located band at the pass's scale, or, when the MRZ came from a fixed band,
 * the whole photo (made once, since only the page mode differs between those passes).
 */
function cropperFor(source, region, { placement }) {
  if (!region) {
    let whole = null
    return () => {
      whole = whole || prepareBand(source, { top: 0, bottom: 1 })
      return whole
    }
  }
  const { rotate180 } = placement
  return (pass) => cropBand(source, region, { charHeight: ocrCharHeight(region, pass.charHeight), rotate180 })
}

/**
 * @param {CanvasImageSource & { width: number, height: number }} source decoded photo
 * @param {import('./reader.js').PlacedResult} mrz a check-digit-verified MRZ reading
 * @param {{ birthDate: string, expiryDate: string, today: string, expiryPrinted: boolean }} context from
 *   issueDateContext
 * @param {() => boolean} [isCurrent] false once a newer scan has started: the remaining passes then skip OCR, so
 *   the new scan's MRZ read waits for one pass at most
 * @returns {Promise<{ issue: Readonly<import('./issue-date.js').IssueDate>, outcome: IssueOutcome, passes: number,
 *   ms: number }>}
 */
export async function readIssueDate(source, mrz, context, isCurrent = () => true) {
  const startedAt = performance.now()
  const ended = (outcome) => ({ issue: pickIssueDate([], context), outcome, passes: 0 })
  const finish = (result) => {
    restoreMrzModel()
    return { ...result, ms: Math.round(performance.now() - startedAt) }
  }
  // The model load (a download the first time) has its own allowance, so it never eats into the passes' budget; a
  // load that stalls past it gives up and frees the OCR worker for the next scan.
  const model = await prepareDateModel(ISSUE_LIMITS.modelReadyMs)
  if (model !== 'ready') return finish(ended(model))
  const region = regionOf(mrz)
  const crop = cropperFor(source, region, mrz)
  const run = (pass) => (isCurrent() ? readDates(crop(pass), pass.pageMode) : Promise.resolve([]))
  const passes = region ? ISSUE_PASSES : WHOLE_PHOTO_PASSES
  const io = { run, now: () => performance.now(), context, cropOf: (pass) => cropKeyOf(region, pass), startedAt: performance.now() }
  const task = readIssuePasses(passes, io)
    .then(({ issue, passes: count }) => ({ issue, outcome: issue.status, passes: count }))
    .catch(() => ended('error'))
  return finish(await withHardStop(task, ISSUE_LIMITS.hardStopMs, ended('timeout')))
}
