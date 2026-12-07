// Shared e2e helpers for the "Date of issue" row: wait until its read has ended, read its outcome, and tally
// outcomes against the ground truth.

/** Wait until the row has left 'pending' (or the MRZ result has no table at all). */
export async function waitForIssueRow(page) {
  await page.waitForFunction(() => {
    const cell = document.getElementById('issue-date')
    return !cell || cell.dataset.status !== 'pending'
  }, null, { timeout: 60000 })
}

/** @returns {Promise<{ status: string, date: string, ms: number | null, text: string }>} */
export async function readIssueRow(page) {
  return page.evaluate(() => {
    const cell = document.getElementById('issue-date')
    if (!cell) return { status: 'missing', date: '', ms: null, text: '' }
    const date = (cell.textContent.match(/\d{2}\.\d{2}\.\d{4}/) || [''])[0]
    return { status: cell.dataset.status, date, ms: cell.dataset.ms ? Number(cell.dataset.ms) : null, text: cell.textContent }
  })
}

// What the "Date of issue" row says per outcome: even a verified date is only offered for the host to confirm.
const ISSUE_WORDING = Object.freeze({
  verified: /^\d{2}\.\d{2}\.\d{4} ✓ matches the expiry date — please confirm$/,
  unverified: /^\d{2}\.\d{2}\.\d{4} — please check$/,
  none: /^not found — type it$/,
  timeout: /^not found — type it$/,
})

/** Does the row's text match the wording for its outcome? (Outcomes without a fixed wording pass.) */
export function hasIssueWording(issue) {
  const wording = ISSUE_WORDING[issue.status]
  return !wording || wording.test(issue.text)
}

/** Tally of issue outcomes; a wrong 'verified' date is the one outcome that must never happen. */
export function issueTally() {
  const counts = { correctVerified: 0, correctUnverified: 0, wrongVerified: 0, wrongUnverified: 0, none: 0 }
  return {
    add(issue, expected) {
      const key = issue.status === 'verified' ? (issue.date === expected ? 'correctVerified' : 'wrongVerified')
        : issue.status === 'unverified' ? (issue.date === expected ? 'correctUnverified' : 'wrongUnverified')
          : 'none'
      counts[key] += 1
      return key
    },
    line: () => `ISSUE correctVerified=${counts.correctVerified} correctUnverified=${counts.correctUnverified} wrongVerified=${counts.wrongVerified} wrongUnverified=${counts.wrongUnverified} none=${counts.none}`,
    counts: () => ({ ...counts }),
  }
}

/** Median and maximum of a list of durations. */
export function timing(values) {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return { median: null, max: null }
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return { median, max: sorted[sorted.length - 1] }
}
