// Test page controller: photo -> MRZ localisation -> OCR -> MRZ parse -> ЕСТИ preview, then the printed date of
// issue from the same photo, checked against the MRZ expiry date.
import { issueDateContext, issueDateMode, toEstiFields } from './pipeline.js'
import { clear, row, warningLine } from './dom.js'
import { decodePhoto, drawScaled } from './image.js'
import { getOcrWorker } from './ocr.js'
import { readMrz } from './reader.js'
import { readIssueDate } from './issue-reader.js'

const PREVIEW_MAX_SIDE = 1200

const $ = (id) => document.getElementById(id)
let lastStats = null
// Each scan gets a number so a slow date-of-issue read never fills in the result of a newer scan.
let scanCount = 0

// Lets the browser paint the MRZ result before the date-of-issue read starts its synchronous crop and OCR set-up.
const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))

// "Date of issue" row: text and tone per outcome of the read.
const ISSUE_VIEW = Object.freeze({
  pending: { text: () => 'reading the printed date…', tone: 'pending' },
  verified: { text: (date) => `${date} ✓ matches the expiry date — please confirm`, tone: 'ok' },
  unverified: { text: (date) => `${date} — please check`, tone: 'warn' },
  none: { text: () => 'not found — type it', tone: 'warn' },
  timeout: { text: () => 'not found — type it', tone: 'warn' },
  error: { text: () => 'could not be read — type it', tone: 'warn' },
  skipped: { text: () => 'type it (retake the photo to read it)', tone: 'warn' },
})

function setStatus(text) {
  $('status').textContent = text
}

function issueRow(outcome) {
  const tr = row('Date of issue', '')
  tr.lastChild.id = 'issue-date'
  showIssueDate(tr.lastChild, outcome, '', null)
  return tr
}

/** Fill the "Date of issue" cell; data-status and data-ms let the test runs read the outcome without the text. */
function showIssueDate(cell, outcome, date, ms) {
  const view = ISSUE_VIEW[outcome]
  cell.textContent = view.text(date)
  cell.className = view.tone
  cell.dataset.status = outcome
  if (ms !== null) cell.dataset.ms = String(ms)
}

function renderResult(result, esti, issueMode, attempts, totalMs) {
  const out = $('result')
  clear(out)
  const verdict = document.createElement('p')
  verdict.className = result && result.valid ? 'ok big' : 'bad big'
  verdict.textContent = result
    ? result.valid
      ? `✓ Read correctly (${result.format}) in ${(totalMs / 1000).toFixed(1)} s`
      : `✗ Code strip found but check digits failed: ${result.invalidFields.join(', ')}. Retake the photo.`
    : '✗ No code strip found. Retake the photo closer, flat and without glare.'
  out.append(verdict)

  if (esti) {
    const table = document.createElement('table')
    table.append(
      row('Citizenship', esti.citizenship || (esti.nationalityCode ? `ask the guest (code ${esti.nationalityCode})` : 'ask the guest'), esti.citizenship ? '' : 'warn'),
      row('Last name (Latin)', esti.latinLastName),
      row('Given names (Latin)', [esti.latinFirstName, esti.latinMiddleName].filter(Boolean).join(' ')),
      row('Names needed in Cyrillic', esti.needsCyrillicNames ? 'yes (Bulgarian citizen)' : 'no'),
      row('Birth date', esti.BirthDate),
      row('Sex', esti.GenderTypeCode || 'ask the guest', esti.GenderTypeCode ? '' : 'warn'),
      row('Document type', esti.IdentityDocumentTypeCode),
      row('Document number', esti.IdentityDocumentNumber),
      row('Issuing country', esti.IdentityDocumentCountryCode || 'enter by hand', esti.IdentityDocumentCountryCode ? '' : 'warn'),
      row('ЕГН', esti.IdentityNumber, esti.egnChecksumOk === false ? 'bad' : ''),
      ...(esti.foreignPersonalNumber ? [row('Personal number (host register only, not ЕГН)', esti.foreignPersonalNumber)] : []),
      ...(issueMode === 'notRequired' ? [] : [issueRow(issueMode === 'read' ? 'pending' : 'skipped')]),
    )
    out.append(table)
    esti.warnings.forEach((warning) => out.append(warningLine(warning)))
    const issueWarnings = document.createElement('div')
    issueWarnings.id = 'issue-warnings'
    out.append(issueWarnings)
  }

  const details = document.createElement('details')
  const summary = document.createElement('summary')
  summary.textContent = `Attempts (${attempts.length}) — stays on this phone`
  details.append(summary)
  attempts.forEach((attempt) => {
    const pre = document.createElement('pre')
    pre.textContent = `${attempt.strategy} · ${attempt.ms} ms · ${attempt.format || 'no MRZ'} · ${attempt.valid ? 'valid' : 'invalid'}\n${attempt.lines.join('\n')}`
    details.append(pre)
  })
  out.append(details)
}

async function scan(file) {
  scanCount += 1
  const scanNumber = scanCount
  const started = performance.now()
  $('send').disabled = true
  clear($('result'))
  setStatus('Reading photo…')
  const source = await decodePhoto(file)
  drawScaled($('preview'), source, PREVIEW_MAX_SIDE)

  const initStarted = performance.now()
  await getOcrWorker(({ status, progress }) => setStatus(`Preparing reader: ${status} ${Math.round((progress || 0) * 100)}%`))
  const initMs = Math.round(performance.now() - initStarted)

  const { best, attempts } = await readMrz(source, (step) => setStatus(`Reading code strip (${step})…`))
  const today = new Date().toISOString().slice(0, 10)
  const { esti, issueMode } = report(file, source, { best, attempts, initMs, totalMs: Math.round(performance.now() - started), today })
  $('send').disabled = false
  if (issueMode === 'read') await fillIssueDate(scanNumber, source, best, issueDateContext(best, esti, today))
}

/** Read the printed date of issue after the MRZ result is shown, and fill its row if this scan is still current. */
async function fillIssueDate(scanNumber, source, best, context) {
  await nextPaint()
  if (scanNumber !== scanCount) return
  const { issue, outcome, passes, ms } = await readIssueDate(source, best, context, () => scanNumber === scanCount)
  const cell = $('issue-date')
  if (scanNumber !== scanCount || !cell) return
  showIssueDate(cell, outcome, issue.date, ms)
  issue.warnings.forEach((warning) => $('issue-warnings').append(warningLine(warning)))
  lastStats = lastStats && { ...lastStats, issueDate: { status: outcome, ms, passes } }
}

function report(file, source, { best, attempts, initMs, totalMs, today }) {
  const esti = best ? toEstiFields(best, { today }) : null
  const issueMode = esti ? issueDateMode(best, esti) : 'skipped'
  setStatus('Done.')
  renderResult(best, esti, issueMode, attempts, totalMs)

  // Anonymous stats only: no names, numbers, dates or images.
  lastStats = {
    userAgent: navigator.userAgent,
    photo: { width: source.width, height: source.height, type: file.type || 'unknown' },
    initMs,
    totalMs,
    result: best ? { format: best.format, valid: best.valid, invalidFields: best.invalidFields } : null,
    documentType: esti ? esti.IdentityDocumentTypeCode : null,
    bulgarian: esti ? esti.needsCyrillicNames : null,
    warningCount: esti ? esti.warnings.length : null,
    attempts: attempts.map(({ strategy, ms, format, valid, invalidFields }) => ({ strategy, ms, format, valid, invalidFields })),
    issueDate: { status: issueMode === 'read' ? 'pending' : issueMode, ms: null, passes: null },
  }
  return { esti, issueMode }
}

async function sendStats() {
  if (!lastStats) return
  $('send').disabled = true
  try {
    const payload = { ...lastStats, mode: 'photo', documentKind: $('kind').value, light: $('light').value }
    const response = await fetch('/stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    setStatus(response.ok ? 'Anonymous stats sent. Thank you!' : `Could not send stats (${response.status}).`)
  } catch {
    setStatus('Could not send stats (no connection to the test server).')
    $('send').disabled = false
  }
}

function onFileChosen(event) {
  const file = event.target.files && event.target.files[0]
  event.target.value = ''
  if (!file) return
  scan(file).catch((error) => {
    setStatus('Something went wrong: ' + (error instanceof Error ? error.message : 'unknown error'))
  })
}

$('camera').addEventListener('change', onFileChosen)
$('library').addEventListener('change', onFileChosen)
$('send').addEventListener('click', () => {
  sendStats()
})
