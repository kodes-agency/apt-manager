// Small DOM helpers shared by the photo page and the live scanner. Text goes in through textContent only.

/** @param {Node} node */
export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild)
}

/**
 * A two-cell table row; an empty value shows as a dash.
 * @param {string} label
 * @param {unknown} value
 * @param {string} [tone] class for the value cell
 * @returns {HTMLTableRowElement}
 */
export function row(label, value, tone) {
  const tr = document.createElement('tr')
  const th = document.createElement('th')
  const td = document.createElement('td')
  th.textContent = label
  td.textContent = value === '' || value === null || value === undefined ? '—' : String(value)
  if (tone) td.className = tone
  tr.append(th, td)
  return tr
}

/**
 * @param {string} text
 * @returns {HTMLParagraphElement}
 */
export function warningLine(text) {
  const p = document.createElement('p')
  p.className = 'warn'
  p.textContent = '⚠ ' + text
  return p
}

/**
 * "Date of issue" texts per outcome of working it out from the expiry date (see issue-date.js). A worked-out date is
 * not shown as verified (no 'ok' tone): no check digit covers it, and the guest confirms it like any other field.
 */
const ISSUE_VIEW = Object.freeze({
  deduced: { text: ([{ date, years }]) => `${date} — worked out from the expiry date (valid ${years} years)`, tone: '' },
  ambiguous: { text: (candidates) => `${candidates.map(({ date }) => date).join(' or ')} — check the card`, tone: 'warn' },
  unknown: { text: () => 'ask the guest — not in the code lines', tone: 'warn' },
  skipped: { text: () => 'ask the guest — the code lines did not verify', tone: 'warn' },
})

/**
 * The "Date of issue" row; data-status lets the test runs read the outcome without the text.
 * @param {import('./issue-date.js').IssueDate} issue any status but 'notRequired' (that has no row)
 * @returns {HTMLTableRowElement}
 */
export function issueRow(issue) {
  const view = ISSUE_VIEW[issue.status]
  const tr = row('Date of issue', view.text(issue.candidates), view.tone)
  tr.lastChild.id = 'issue-date'
  tr.lastChild.dataset.status = issue.status
  return tr
}
