// Pure rules for capturing the code-line side (no DOM). No check digit covers the name line, so a frame whose check
// digits pass can still carry a misread name (H read as W, a stray letter before it): the live scan keeps reading
// frames of the same document until two agree on the name, within a small budget.

/**
 * `agreeing`: frames that must read the same name. `maxReadings`, `maxMs` (counted from the first reading): when to
 * stop waiting for agreement and take the name read most often.
 */
export const NAME_VOTES = Object.freeze({ agreeing: 2, maxReadings: 4, maxMs: 4000 })

/**
 * @typedef {{ format: string, documentNumber: string | null, fields: Readonly<Record<string, string | null>> }} Reading
 *   the parts of a check-digit-valid MRZ reading the votes compare
 * @typedef {{ frames: number, agreed: boolean, lines: string[] }} NameVotes how a captured name was read: the frames
 *   voted with, whether enough of them agreed, and the name line as each read it (for the review's test details)
 */

/** @param {Reading} reading */
const nameOf = (reading) => `${reading.fields.lastName || ''}<<${reading.fields.firstName || ''}`

/**
 * Two readings of one document: every field a check digit covers is the same, and so are the codes the date of issue
 * is worked out by (issue-date.js), which no check digit covers.
 * @param {Reading} a
 * @param {Reading} b
 * @returns {boolean}
 */
export const sameDocument = (a, b) =>
  a.format === b.format &&
  a.documentNumber === b.documentNumber &&
  a.fields.birthDate === b.fields.birthDate &&
  a.fields.expirationDate === b.fields.expirationDate &&
  a.fields.documentCode === b.fields.documentCode &&
  a.fields.issuingState === b.fields.issuingState &&
  a.fields.nationality === b.fields.nationality

/**
 * The readings after another one whose check digits passed: a reading of another document starts them again.
 * @template {Reading} R
 * @param {ReadonlyArray<R>} readings of one document, oldest first
 * @param {R} reading
 * @returns {ReadonlyArray<R>}
 */
export function addReading(readings, reading) {
  const kept = readings.length > 0 && sameDocument(readings[0], reading) ? readings : []
  return Object.freeze([...kept, reading])
}

/**
 * The reading to capture, or null to read another frame. Agreed: the latest reading, once its name has been read in
 * `agreeing` frames. Otherwise, when `maxReadings` or `maxMs` is spent: the latest reading of the most-read name.
 * @template {Reading} R
 * @param {ReadonlyArray<R>} readings of one document ({@link sameDocument}), oldest first
 * @param {number} elapsedMs since the first of them
 * @param {typeof NAME_VOTES} [limits]
 * @returns {{ reading: R, agreed: boolean, frames: number } | null}
 */
export function nameDecision(readings, elapsedMs, limits = NAME_VOTES) {
  if (readings.length === 0) return null
  const counts = readings.reduce((acc, reading) => ({ ...acc, [nameOf(reading)]: (acc[nameOf(reading)] || 0) + 1 }), {})
  const latest = readings[readings.length - 1]
  if (counts[nameOf(latest)] >= limits.agreeing) return { reading: latest, agreed: true, frames: readings.length }
  if (readings.length < limits.maxReadings && elapsedMs < limits.maxMs) return null
  const most = Math.max(...Object.values(counts))
  const chosen = [...readings].reverse().find((reading) => counts[nameOf(reading)] === most)
  return { reading: chosen, agreed: false, frames: readings.length }
}
