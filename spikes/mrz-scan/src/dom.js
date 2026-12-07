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
