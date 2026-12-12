// Pure scan loop (no DOM): try plans stage by stage until one reads with valid check digits, within a pass and
// time budget, keeping the reading with the fewest failed check digits. OCR and the clock are injected.

export interface ScanLimits {
  readonly maxPasses: number
  readonly maxMs: number
}

/**
 * Stop starting new OCR passes after this many, or after this long. A phone is several times slower than a
 * desktop, and asking for a retake beats a long wait on a photo that will not read.
 */
export const SCAN_LIMITS: ScanLimits = Object.freeze({
  maxPasses: 12,
  maxMs: 9000,
})

/** The parts of an MRZ reading the loop looks at. */
export interface Reading {
  readonly valid: boolean
  readonly invalidFields: readonly string[]
}

/** May the scan start another OCR pass? `passes` already run, `elapsedMs` since the scan started. */
export function withinBudget(
  {
    passes,
    elapsedMs,
  }: { readonly passes: number; readonly elapsedMs: number },
  limits: ScanLimits = SCAN_LIMITS,
): boolean {
  return passes < limits.maxPasses && elapsedMs < limits.maxMs
}

/** The reading with fewer failed check digits; on a tie, or when `candidate` is null, the earlier `best` stays. */
export function fewerInvalid<TReading extends Reading>(
  candidate: TReading | null,
  best: TReading | null,
): TReading | null {
  if (!candidate) return best
  if (!best) return candidate
  return candidate.invalidFields.length < best.invalidFields.length
    ? candidate
    : best
}

export interface ScanIo<TPlan, TAttempt, TReading extends Reading> {
  readonly run: (
    plan: TPlan,
  ) => Promise<{ result: TReading | null; attempt: TAttempt }>
  readonly now: () => number
  readonly current?: () => boolean
  readonly limits?: ScanLimits
}

export interface ScanOutcome<TAttempt, TReading extends Reading> {
  readonly best: TReading | null
  readonly attempts: TAttempt[]
}

/**
 * Run plans stage by stage (`stages` are lazily built lists of plans, cheapest first). A stage is built only when
 * the scan reaches it with budget left (so slow localisation is skipped too), and the scan stops at the first valid
 * reading or when the budget is spent. The passes run one after another on purpose: OCR is the bottleneck.
 */
export async function runStages<TPlan, TAttempt, TReading extends Reading>(
  stages: ReadonlyArray<() => readonly TPlan[]>,
  {
    run,
    now,
    current,
    limits = SCAN_LIMITS,
  }: ScanIo<TPlan, TAttempt, TReading>,
): Promise<ScanOutcome<TAttempt, TReading>> {
  const started = now()
  let attempts: TAttempt[] = []
  let best: TReading | null = null
  const hasBudget = (): boolean =>
    (current?.() ?? true) &&
    withinBudget(
      { passes: attempts.length, elapsedMs: now() - started },
      limits,
    )
  for (const stage of stages) {
    if (!hasBudget()) break
    for (const plan of stage()) {
      if (!hasBudget()) break
      // One OCR pass at a time: each result decides whether to go on
      const { result, attempt } = await run(plan)
      attempts = [...attempts, attempt]
      if (result && result.valid) return { best: result, attempts }
      best = fewerInvalid(result, best)
    }
  }
  return { best, attempts }
}
