// Test page controller: photo -> MRZ localisation -> OCR -> MRZ parse -> ЕСТИ preview. Only the code lines are read;
// the date of issue is worked out from their expiry date (issue-date.js).
import { localIsoDate, toEstiFields } from './pipeline.js'
import { clear, issueRow, row, warningLine } from './dom.js'
import { decodePhoto, drawScaled } from './image.js'
import { issueDateOf } from './issue-date.js'
import { getOcrWorker } from './ocr.js'
import { readMrz } from './reader.js'

const PREVIEW_MAX_SIDE = 1200

const $ = (id) => document.getElementById(id)
let lastStats = null

function setStatus(text) {
  $('status').textContent = text
}

function renderResult(result, esti, issue, attempts, totalMs) {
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
      ...(issue.status === 'notRequired' ? [] : [issueRow(issue)]),
    )
    out.append(table)
    esti.warnings.forEach((warning) => out.append(warningLine(warning)))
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
  const today = localIsoDate()
  report(file, source, { best, attempts, initMs, totalMs: Math.round(performance.now() - started), today })
  $('send').disabled = false
}

function report(file, source, { best, attempts, initMs, totalMs, today }) {
  const esti = best ? toEstiFields(best, { today }) : null
  const issue = esti ? issueDateOf(best, esti, today) : null
  setStatus('Done.')
  renderResult(best, esti, issue, attempts, totalMs)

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
    issueDate: issue && { status: issue.status },
  }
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
