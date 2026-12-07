// Screen of the live scanner: which screen shows, the step label and guide shape, the hint, the name chips, the
// buttons, and the review table. No scanning logic here. Text goes in through textContent only.
import { suggestCyrillic } from './cyrillic.js'
import { clear, row, warningLine } from './dom.js'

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
  front: 'Now the front of the card, inside the frame',
  pageNames: 'Hold still — reading your name in Cyrillic',
})
const STEP_LABELS = Object.freeze({
  back: ['1 / 2', 'Back of the card'],
  front: ['2 / 2', 'Front of the card'],
  page: ['1 / 1', 'Passport photo page'],
  pageNames: ['1 / 1', 'Passport photo page'],
})
// Shown on the front, where the guide has no code lines to steer by.
const FRONT_READ = Object.freeze({ front: 'Reading the front… hold still', pageNames: 'Reading your name… hold still' })

const ISSUE_VIEW = Object.freeze({
  pending: { text: () => 'reading the printed date…', tone: 'pending' },
  verified: { text: (date) => `${date} ✓ matches the expiry date — please confirm`, tone: 'ok' },
  unverified: { text: (date) => `${date} — please check`, tone: 'warn' },
  none: { text: () => 'not found — type it', tone: 'warn' },
  timeout: { text: () => 'not found — type it', tone: 'warn' },
  error: { text: () => 'could not be read — type it', tone: 'warn' },
  skipped: { text: () => 'type it (scan again to read it)', tone: 'warn' },
})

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
  const label = STEP_LABELS[flow.step]
  if (label) {
    const chip = $('step-label')
    clear(chip)
    const strong = document.createElement('strong')
    strong.textContent = label[0]
    chip.append(strong, ` · ${label[1]}`)
  }
  $('scanner').dataset.shape = flow.doc === 'passport' || flow.step === 'page' ? 'page' : 'card'
  $('mrz-zone').hidden = !(flow.step === 'back' || flow.step === 'page')
  setGuide('searching')
  showButtons({})
  showNameChips(null)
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
  const view = key === 'read' && FRONT_READ[step] ? { text: FRONT_READ[step], tone: 'ok' } : HINTS[key]
  hint.textContent = key === 'preparing' && Number.isFinite(percent) ? `${view.text} ${Math.round(percent)}%` : view.text
  hint.dataset.tone = view.tone
}

/** @param {'searching' | 'ready' | 'success'} state */
export function setGuide(state) {
  $('guide').dataset.state = state
}

/** @param {{ shutter?: boolean, skip?: boolean, retry?: boolean }} visible */
export function showButtons({ shutter = false, skip = false, retry = false }) {
  $('shutter').hidden = !shutter
  $('skip').hidden = !skip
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

/** @param {boolean} on */
export function showFlip(on) {
  $('flip').hidden = !on
  $('hint').hidden = on
}

/**
 * One chip per MRZ name token: the Latin spelling until the front confirms it, then the confirmed spelling, marked
 * for a check when it corrected the code lines.
 * @param {{ tokens: string[], confirmed: Readonly<Record<string, string>>,
 *   corrected?: Readonly<Record<string, string>> } | null} progress
 */
export function showNameChips(progress) {
  const list = $('name-progress')
  clear(list)
  list.hidden = !progress || progress.tokens.length === 0
  if (!progress) return
  for (const token of progress.tokens) {
    const item = document.createElement('li')
    const spelling = progress.confirmed[token]
    const corrected = Boolean(progress.corrected && Object.hasOwn(progress.corrected, token))
    item.textContent = spelling ? `${spelling} ${corrected ? '?' : '✓'}` : token
    item.dataset.found = spelling ? (corrected ? 'check' : 'true') : 'false'
    list.append(item)
  }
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

const isCorrected = (names, tokens) => Boolean(names) && tokens.some((token) => Object.hasOwn(names.corrected, token))

/**
 * A Cyrillic name field: the spelling read on the front when every token of it agreed (asking for a check when OCR
 * also read another spelling of it, or when it corrected the code lines), else a suggestion from the Latin name.
 */
function cyrillicRow(label, tokens, names) {
  if (tokens.length === 0) return row(label, '')
  const confirmed = names && tokens.every((token) => !names.missing.includes(token))
  if (!confirmed) return row(label, `${suggestCyrillic(tokens.join(' '))} — suggestion, please check`, 'warn')
  const read = tokens.map((token) => names.confirmed[token]).join(' ')
  if (isCorrected(names, tokens)) return row(label, `${read} — read from the front, please check`, 'warn')
  return tokens.some((token) => names.contested.includes(token))
    ? row(label, `${read} — read from the document, please check`, 'warn')
    : row(label, `${read} ✓ read from the document`, 'ok')
}

/**
 * A Latin name field as the code lines give it, with what the front reads when it spelled a token differently (a
 * misread, or a document's own Latin spelling).
 */
function latinRow(label, tokens, names) {
  const asRead = tokens.join(' ')
  if (!isCorrected(names, tokens)) return row(label, asRead)
  const front = tokens.map((token) => names.corrected[token] ?? token).join(' ')
  return row(label, `${asRead} — the front reads ${front}, please check`, 'warn')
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

function issueRow(issue) {
  const view = ISSUE_VIEW[issue ? issue.status : 'pending'] || ISSUE_VIEW.none
  const tr = row('Date of issue', view.text(issue ? issue.date : ''), view.tone)
  tr.lastChild.id = 'issue-date'
  tr.lastChild.dataset.status = issue ? issue.status : 'pending'
  if (issue) tr.lastChild.dataset.source = issue.source
  return tr
}

/**
 * @typedef {{ esti: ReturnType<typeof import('./pipeline.js').toEstiFields>, mrz: import('./reader.js').PlacedResult,
 *   doc: 'id' | 'passport', tokens: import('./names.js').NameTokens,
 *   names: import('./names.js').NameVerdict | null, frontSkipped: boolean,
 *   issueMode: 'read' | 'skipped' | 'notRequired', issue: import('./front-progress.js').ShownIssue | null,
 *   nameVotes: import('./name-votes.js').NameVotes | null }} ReviewData
 */

/** @param {ReviewData} data */
export function renderReview({ esti, mrz, doc, tokens, names, frontSkipped, issueMode, issue, nameVotes }) {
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
      cyrillicRow('Фамилия', tokens.last, names),
      cyrillicRow('Име', tokens.given.slice(0, 1), names),
      cyrillicRow('Презиме', tokens.given.slice(1), names),
    )
  }
  table.append(
    sectionRow('From the code lines'),
    latinRow('Last name (Latin)', tokens.last, names),
    latinRow('Given names (Latin)', tokens.given, names),
    row('Birth date', esti.BirthDate),
    row('Sex', esti.GenderTypeCode || 'ask the guest', esti.GenderTypeCode ? '' : 'warn'),
    row('Citizenship', esti.citizenship || 'ask the guest', esti.citizenship ? '' : 'warn'),
    row('Document type', esti.IdentityDocumentTypeCode),
    row('Document number', esti.IdentityDocumentNumber),
    row('Issuing country', esti.IdentityDocumentCountryCode || 'enter by hand', esti.IdentityDocumentCountryCode ? '' : 'warn'),
    ...(esti.needsCyrillicNames ? [row('ЕГН', esti.IdentityNumber, esti.egnChecksumOk === false ? 'bad' : '')] : []),
    ...(esti.foreignPersonalNumber ? [row('Personal number (host register only)', esti.foreignPersonalNumber)] : []),
    ...(issueMode === 'notRequired' ? [] : [issueRow(issueMode === 'skipped' ? { date: '', status: 'skipped', warnings: [], source: 'none' } : issue)]),
    ...nameLineRows(nameVotes),
  )
  body.append(table)
  const warnings = [
    ...esti.warnings,
    ...(issue ? issue.warnings : []),
    ...(frontSkipped && esti.needsCyrillicNames ? ['The front was skipped: check the Cyrillic names.'] : []),
    ...(nameVotes && !nameVotes.agreed && !names?.confirmsCodeLines
      ? ['The name in the code lines did not read the same twice: check it.']
      : []),
  ]
  warnings.forEach((warning) => body.append(warningLine(warning)))
}

/** @param {string} text */
export function setStatus(text) {
  $('status').textContent = text
}
