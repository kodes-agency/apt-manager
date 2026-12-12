// The text of `pnpm scorecard`: one block per month, counts only. Pure.
import type { ScorecardMonth } from '#/flows/v1-scorecard'

const share = (part: number, whole: number) => `${part} of ${whole}`

function block(month: ScorecardMonth): string {
  return [
    month.month,
    `  1 Whole path      ${share(month.cleanStays, month.stays)} stays ran with no hand fix`,
    `  2 Silent lockout  at risk ${month.staysAtRisk}, alerted in time ${month.alertedInTime}, lockbox shown ${month.shownFallback}, SILENT ${month.silentLockouts} (target 0)`,
    `  3 Wrong code      shown for another apartment ${month.shownForOtherApartment} (target 0); held on a door another stay uses ${month.heldOverlapping}, never alerted ${month.heldOverlappingUnreported} (target 0)`,
    `  4 ЕСТИ on time    ${share(month.guestsExportedOnTime, month.guests)} guests exported by the end of arrival day; corrections pending ${month.correctionsPending}`,
    `  7 Scanner         ${share(month.guestsScanned, month.guests)} guests entered by scan (typed ${month.guestsTyped}, by the owner ${month.guestsEnteredByOwner}); the read rate is \`pnpm bench:mrz\``,
    `  - Language        completed check-ins by page language: English ${month.checkInsEnglish}, Bulgarian ${month.checkInsBulgarian}, not recorded ${month.checkInsNoLanguage}`,
  ].join('\n')
}

/** The scorecard as text. `months` is oldest first, as `loadV1Scorecard` gives it. */
export function formatScorecard(
  months: readonly ScorecardMonth[],
  today: string,
): string {
  const header = `v1 scorecard, stays arrived before ${today}, by month of arrival (definitions: src/flows/v1-scorecard.ts)`
  if (months.length === 0) return `${header}\n\nNo stays have arrived yet.`
  return [header, ...months.map(block)].join('\n\n')
}
