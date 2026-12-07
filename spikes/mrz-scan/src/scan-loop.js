// Pure scan loop (no DOM): try plans stage by stage until one reads with valid check digits, within a pass and
// time budget, keeping the reading with the fewest failed check digits. OCR and the clock are injected.

/**
 * Stop starting new OCR passes after this many, or after this long. A phone is several times slower than a
 * desktop, and asking for a retake beats a long wait on a photo that will not read.
 */
export const SCAN_LIMITS = Object.freeze({ maxPasses: 12, maxMs: 9000 })

/**
 * @typedef {{ maxPasses: number, maxMs: number }} ScanLimits
 * @typedef {{ valid: boolean, invalidFields: string[] }} Reading the parts of an MRZ result the loop looks at
 */

/**
 * May the scan start another OCR pass?
 * @param {{ passes: number, elapsedMs: number }} spent passes already run and time since the scan started
 * @param {ScanLimits} [limits]
 * @returns {boolean}
 */
export function withinBudget({ passes, elapsedMs }, limits = SCAN_LIMITS) {
  return passes < limits.maxPasses && elapsedMs < limits.maxMs
}

/**
 * The reading with fewer failed check digits; on a tie, or when `candidate` is null, the earlier `best` stays.
 * @template {Reading} R
 * @param {R | null} candidate
 * @param {R | null} best
 * @returns {R | null}
 */
export function fewerInvalid(candidate, best) {
  if (!candidate) return best
  if (!best) return candidate
  return candidate.invalidFields.length < best.invalidFields.length ? candidate : best
}

/**
 * Run plans stage by stage. A stage is built only when the scan reaches it with budget left (so slow
 * localisation is skipped too), and the scan stops at the first valid reading or when the budget is spent.
 * @template P, A
 * @template {Reading} R
 * @param {ReadonlyArray<() => P[]>} stages lazily built lists of plans, cheapest first
 * @param {{ run: (plan: P) => Promise<{ result: R | null, attempt: A }>, now: () => number,
 *   limits?: ScanLimits }} io
 * @returns {Promise<{ best: R | null, attempts: A[] }>}
 */
export async function runStages(stages, { run, now, limits = SCAN_LIMITS }) {
  const started = now()
  let attempts = []
  let best = null
  const hasBudget = () => withinBudget({ passes: attempts.length, elapsedMs: now() - started }, limits)
  for (const stage of stages) {
    if (!hasBudget()) break
    for (const plan of stage()) {
      if (!hasBudget()) break
      const { result, attempt } = await run(plan)
      attempts = [...attempts, attempt]
      if (result && result.valid) return { best: result, attempts }
      best = fewerInvalid(result, best)
    }
  }
  return { best, attempts }
}

/**
 * Where the best reading's code lines are: its own placement, or, for a reading from a fixed band of the photo, the
 * first located band whose reading passed its check digits as the same MRZ format. A band whose reading failed is
 * never borrowed: it may hold other text that only looked like code lines.
 * @template T
 * @param {{ format: string, valid: boolean, placement: T | null } | null} best
 * @param {ReadonlyArray<{ format: string, valid: boolean, placement: T | null }>} readings every parsed reading, in
 *   scan order
 * @returns {T | null}
 */
export function placementOf(best, readings) {
  if (!best) return null
  if (best.placement) return best.placement
  const located = readings.find((reading) => reading.placement && reading.valid && reading.format === best.format)
  return located ? located.placement : null
}

/**
 * The code lines an attempt may show on the page: only those of a reading that passed its check digits (the code
 * strip itself). What a failed or unparsed read saw is never kept for display: it can be other printed text, such as
 * the home address above the code lines.
 * @param {{ valid: boolean, lines: ReadonlyArray<string> } | null} result
 * @returns {string[]}
 */
export function shownLines(result) {
  return result && result.valid ? [...result.lines] : []
}
