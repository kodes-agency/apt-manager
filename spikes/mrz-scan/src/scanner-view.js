// Screen of the live scanner: which screen shows, the step label and guide shape, the hint, the buttons, and the
// review table. No scanning logic here. Text goes in through textContent only.
import { suggestCyrillic } from './cyrillic.js'
import { clear, issueRow, row, warningLine } from './dom.js'

const $ = (id) => document.getElementById(id)

/** Hint texts, with a tone for the pill. `find` depends on the side being scanned. */
const HINTS = Object.freeze({
  starting: { text: 'Starting the camera…', tone: '' },
  preparing: { text: 'Preparing the reader…', tone: '' },
  dark: { text: 'Too dark — find more light', tone: 'warn' },
  glare: { text: 'Glare — tilt the card a little away from the light', tone: 'warn' },
  closer: { text: 'Move a little closer', tone: '' },
  further: { text: 'Move a little further away', tone: '' },
  straighten: { text: 'Hold the document straight in the frame', tone: '' },
  steady: { text: 'Hold still — or move back a little if it looks blurry', tone: 'warn' },
  read: { text: 'Reading… hold still', tone: 'ok' },
  confirm: { text: 'Got it — hold still a moment', tone: 'ok' },
  manual: { text: 'Reading the photo…', tone: '' },
  manualFailed: { text: 'Could not read that one — keep the code lines in the box', tone: 'warn' },
  failed: { text: 'The reader stopped. Check the connection and try again.', tone: 'warn' },
})
const FIND = Object.freeze({
  back: 'Show the back of the card — code lines at the bottom',
  page: 'Show the photo page — code lines at the bottom',
})
const STEP_LABELS = Object.freeze({ back: 'Back of the card', page: 'Passport photo page' })

/** @param {'intro' | 'scanner' | 'review'} name */
export function showScreen(name) {
  for (const id of ['intro', 'scanner', 'review']) $(id).hidden = id !== name
  if (name !== 'scanner') document.documentElement.style.removeProperty('overflow')
  else document.documentElement.style.overflow = 'hidden'
}

/** @param {import('./camera.js').CameraProblem | 'stopped' | null} problem */
export function showCameraProblem(problem) {
  const texts = {
    denied: 'Camera access was blocked. Allow the camera for this page in your browser settings, or use a photo instead.',
    missing: 'No camera was found on this device. Use a photo instead.',
    insecure: 'The live camera needs the secure page: open the https:// address (port 8443), or use a photo instead.',
    unsupported: 'This browser does not let pages use the camera. Open the link in Safari or Chrome, or use a photo instead.',
    busy: 'The camera is in use by another app. Close it and try again.',
    error: 'The camera could not start. Try again, or use a photo instead.',
    stopped: 'The camera stopped (another app may have taken it). Try again.',
  }
  $('camera-problem').hidden = !problem
  $('camera-problem').textContent = problem ? texts[problem] : ''
}

/**
 * Step label, guide shape and the code-line zone for a flow step.
 * @param {import('./flow.js').Flow} flow
 */
export function showStep(flow) {
  if (STEP_LABELS[flow.step]) $('step-label').textContent = STEP_LABELS[flow.step]
  $('scanner').dataset.shape = flow.doc === 'passport' || flow.step === 'page' ? 'page' : 'card'
  setGuide('searching')
  showButtons({})
}

/**
 * @param {keyof typeof HINTS | 'find'} key
 * @param {import('./flow.js').Step} step
 * @param {number} [percent] loading progress for 'preparing'
 */
export function showHint(key, step, percent) {
  const hint = $('hint')
  if (key === 'find') {
    hint.textContent = FIND[step] || FIND.back
    hint.dataset.tone = ''
    return
  }
  const view = HINTS[key]
  hint.textContent = key === 'preparing' && Number.isFinite(percent) ? `${view.text} ${Math.round(percent)}%` : view.text
  hint.dataset.tone = view.tone
}

/** @param {'searching' | 'ready' | 'success'} state */
export function setGuide(state) {
  $('guide').dataset.state = state
}

/** @param {{ shutter?: boolean, retry?: boolean }} visible */
export function showButtons({ shutter = false, retry = false }) {
  $('shutter').hidden = !shutter
  $('retry').hidden = !retry
}

/** @param {boolean} available */
export function showTorch(available) {
  $('torch').hidden = !available
  $('torch').setAttribute('aria-pressed', 'false')
}

/** @param {boolean} on */
export function setTorchPressed(on) {
  $('torch').setAttribute('aria-pressed', String(on))
}

/** Where the guide frame is, relative to the video element, and the video element's size (CSS pixels). */
export function guideBox() {
  const video = $('video').getBoundingClientRect()
  const guide = $('guide').getBoundingClientRect()
  return {
    guide: { left: guide.left - video.left, top: guide.top - video.top, width: guide.width, height: guide.height },
    viewport: { width: video.width, height: video.height },
  }
}

function sectionRow(title) {
  const tr = document.createElement('tr')
  tr.className = 'section'
  const th = document.createElement('th')
  th.colSpan = 2
  th.textContent = title
  tr.append(th)
  return tr
}

/**
 * A Cyrillic name field of a Bulgarian: the code lines hold only the Latin spelling, so the field gets a suggestion
 * for the guest to check (A can be А or Ъ, Y can be Й or Ь: see cyrillic.js).
 * @param {string} label
 * @param {string} latin
 */
function cyrillicRow(label, latin) {
  if (!latin) return row(label, '')
  return row(label, `${suggestCyrillic(latin)} — suggested from the Latin, please check`, 'warn')
}

/** Spike diagnostics: the name line as OCR read it in each frame the capture voted with. Shown on the phone only. */
function nameLineRows(nameVotes) {
  if (!nameVotes) return []
  const frames = `${nameVotes.frames} frame${nameVotes.frames === 1 ? '' : 's'}`
  const summary = nameVotes.agreed ? `read the same in ${frames}` : `not read the same twice (${frames})`
  return [
    sectionRow('Test details'),
    row('Name line', summary, nameVotes.agreed ? 'ok' : 'warn'),
    ...nameVotes.lines.map((line, index) => row(`Frame ${index + 1} read`, line, 'code')),
  ]
}

/**
 * @typedef {{ esti: ReturnType<typeof import('./pipeline.js').toEstiFields>, mrz: import('./reader.js').PlacedResult,
 *   doc: 'id' | 'passport', issue: import('./issue-date.js').IssueDate,
 *   nameVotes: import('./name-votes.js').NameVotes | null }} ReviewData
 */

/** @param {ReviewData} data */
export function renderReview({ esti, mrz, doc, issue, nameVotes }) {
  const body = $('review-body')
  clear(body)
  const verdict = document.createElement('p')
  verdict.className = mrz.valid ? 'verdict ok' : 'verdict bad'
  verdict.textContent = mrz.valid
    ? `✓ ${doc === 'passport' ? 'Passport' : 'ID card'} read (${mrz.format}), check digits correct`
    : `✗ Check digits failed (${mrz.invalidFields.join(', ')}): scan again`
  body.append(verdict)

  const table = document.createElement('table')
  if (esti.needsCyrillicNames) {
    table.append(
      sectionRow('Name in Cyrillic (for ЕСТИ)'),
      cyrillicRow('Фамилия', esti.latinLastName),
      cyrillicRow('Име', esti.latinFirstName),
      cyrillicRow('Презиме', esti.latinMiddleName),
    )
  }
  table.append(
    sectionRow('From the code lines'),
    row('Last name (Latin)', esti.latinLastName),
    row('Given names (Latin)', [esti.latinFirstName, esti.latinMiddleName].filter(Boolean).join(' ')),
    row('Birth date', esti.BirthDate),
    row('Sex', esti.GenderTypeCode || 'ask the guest', esti.GenderTypeCode ? '' : 'warn'),
    row('Citizenship', esti.citizenship || 'ask the guest', esti.citizenship ? '' : 'warn'),
    row('Document type', esti.IdentityDocumentTypeCode),
    row('Document number', esti.IdentityDocumentNumber),
    row('Issuing country', esti.IdentityDocumentCountryCode || 'enter by hand', esti.IdentityDocumentCountryCode ? '' : 'warn'),
    ...(esti.needsCyrillicNames ? [row('ЕГН', esti.IdentityNumber, esti.egnChecksumOk === false ? 'bad' : '')] : []),
    ...(esti.foreignPersonalNumber ? [row('Personal number (host register only)', esti.foreignPersonalNumber)] : []),
    ...(issue.status === 'notRequired' ? [] : [issueRow(issue)]),
    ...nameLineRows(nameVotes),
  )
  body.append(table)
  const warnings = [
    ...esti.warnings,
    ...(nameVotes && !nameVotes.agreed ? ['The name in the code lines did not read the same twice: check it.'] : []),
  ]
  warnings.forEach((warning) => body.append(warningLine(warning)))
}

/** @param {string} text */
export function setStatus(text) {
  $('status').textContent = text
}
