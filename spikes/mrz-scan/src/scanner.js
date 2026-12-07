// Live scanner controller: the camera opens in the page, the guide frame and hints lead the guest, and each side is
// captured by itself once it reads. ID card: back (code lines, then the printed date of issue from that frame), turn
// over, front (Cyrillic names for Bulgarians; for others, proof it is the same card and the date of issue if still
// missing). Passport: the data page (and, for Bulgarians, the Cyrillic names on it). Nothing leaves the phone except
// the anonymous test stats the tester chooses to send.
import { cameraProblem, cameraUnavailable, grabRegion, setTorch, startCamera, stopCamera } from './camera.js'
import { INITIAL_FLOW, nextFlow } from './flow.js'
import { FRONT_LIMITS, combineIssue, frontComplete } from './front-progress.js'
import { GUIDE_LIMITS, guideToVideo, isReadable, mrzHint, surfaceHint } from './guide.js'
import { copyCanvas, releaseCanvas } from './image.js'
import { pickIssueDate } from './issue-date.js'
import { ISSUE_LIMITS, withHardStop } from './issue-loop.js'
import { readIssueDate } from './issue-reader.js'
import { VOTE_CHAR_HEIGHTS, frameLight, lookAtFrame, readBand, readFrontFrame } from './live.js'
import { nameDecision, sameDocument } from './name-votes.js'
import { addSightings, matchNames, mrzNameTokens, nameVerdict, nearMatches } from './names.js'
import { getOcrWorker, prepareModel, resetOcr } from './ocr.js'
import { issueDateContext, issueDateMode, toEstiFields } from './pipeline.js'
import { readMrz } from './reader.js'
import * as view from './scanner-view.js'

// Share of the guide's size added around it when copying the frame: a document held a little off still fits.
const GUIDE_MARGIN = 0.08
const IDLE_MS = 120
const SHUTTER_AFTER_MS = 8000
const SUCCESS_MS = 650
const FLIP_MS = 2000
const VIBRATE_MS = 40
// A single OCR read that takes longer than this has hung (a worker the browser killed, a stalled download).
const READ_WATCHDOG_MS = 20000
const TIMED_OUT = Symbol('timed out')

const $ = (id) => document.getElementById(id)
const video = /** @type {HTMLVideoElement} */ ($('video'))
// The camera frame under the guide, redrawn for every frame; a captured frame is copied out of it.
const frameCanvas = document.createElement('canvas')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const now = () => performance.now()
const onCodeLineStep = () => flow.step === 'back' || flow.step === 'page'

/**
 * Everything one scan has found. Replaced, never changed in place; `id` tells late async work which scan it was for.
 * @typedef {{ id: number, startedAt: number, mrz: import('./reader.js').PlacedResult | null,
 *   esti: ReturnType<typeof toEstiFields> | null, today: string, frameSize: { width: number, height: number } | null,
 *   cameraSize: { width: number, height: number } | null,
 *   backIssue: import('./front-progress.js').BackIssue | null, backIssueDone: boolean,
 *   names: import('./names.js').NameVerdict | null, frontIssue: import('./issue-date.js').IssueDate | null,
 *   backMs: number | null, frontMs: number | null, backFrames: number, frontFrames: number, manual: boolean,
 *   frontSkipped: boolean, statsSent: boolean, nameVotes: import('./name-votes.js').NameVotes | null }} Scan
 * @typedef {{ reading: import('./reader.js').PlacedResult, frame: HTMLCanvasElement }} Vote a reading whose check
 *   digits passed, with a copy of the frame it came from
 */

let flow = INITIAL_FLOW
/** @type {import('./camera.js').Camera | null} */
let camera = null
let torchOn = false
let loopId = 0
// Bumped by every start and every close: a camera start that finishes after the guest closed the scanner is dropped.
let startId = 0
let scanCount = 0
let readerReady = false
let flipTimer = null
// The date-of-issue read of the captured code-line frame. The front waits for it: the one OCR worker would otherwise
// switch models back and forth on every pass (Bulgarian front), and its time limit would run out while it queued
// behind front reads (Latin front).
let backIssueTask = Promise.resolve()
/** @type {Readonly<Scan>} */
let scan = newScan()
let lastStats = null

/** @returns {Readonly<Scan>} */
function newScan() {
  scanCount += 1
  return Object.freeze({
    id: scanCount, startedAt: now(), mrz: null, esti: null, today: new Date().toISOString().slice(0, 10), frameSize: null,
    cameraSize: null, backIssue: null, backIssueDone: false, names: null, frontIssue: null, backMs: null, frontMs: null,
    backFrames: 0, frontFrames: 0, manual: false, frontSkipped: false, statsSent: false, nameVotes: null,
  })
}

/** Apply changes to the scan, but only while it is still the current one. */
function update(scanId, changes) {
  if (scan.id === scanId) scan = Object.freeze({ ...scan, ...changes })
}

const vibrate = () => {
  if (typeof navigator.vibrate === 'function') navigator.vibrate(VIBRATE_MS)
}

/** The area under the guide in the current video frame (in the shared frame canvas), or null before the video runs. */
function grabFrame() {
  if (!video.videoWidth) return null
  const { guide, viewport } = view.guideBox()
  const region = guideToVideo(guide, viewport, { width: video.videoWidth, height: video.videoHeight }, GUIDE_MARGIN)
  return region.width > 1 && region.height > 1 ? grabRegion(video, region, frameCanvas) : null
}

/** An OCR read with a watchdog: a read that hangs throws away the OCR worker and fails the loop (Retry shows). */
async function guarded(read) {
  const result = await withHardStop(read, READ_WATCHDOG_MS, TIMED_OUT)
  if (result === TIMED_OUT) {
    resetOcr()
    readerReady = false
    throw new Error('OCR read timed out')
  }
  return result
}

function showReaderProgress({ status, progress }) {
  if (!readerReady && /load|initializ/i.test(String(status))) view.showHint('preparing', flow.step, (progress || 0) * 100)
}

// ---- steps ----

function dispatch(event) {
  const previous = flow
  flow = nextFlow(flow, event)
  if (flow !== previous) enterStep(flow)
}

function enterStep(state) {
  stopLoop()
  view.showStep(state)
  switch (state.step) {
    case 'choose':
      closeCamera()
      view.showScreen('intro')
      return
    case 'back':
    case 'page':
      startLoop(codeLineLoop)
      return
    case 'flip':
      showFlip()
      return
    case 'front':
    case 'pageNames':
      startLoop(frontLoop)
      return
    case 'review':
      closeCamera()
      showReview()
      return
    default:
  }
}

/** Back to the start from anywhere, including while the camera is still starting. Late work of this scan is dropped. */
function restart() {
  startId += 1
  clearTimeout(flipTimer)
  view.showFlip(false)
  scan = newScan()
  flow = INITIAL_FLOW
  enterStep(flow)
}

function showFlip() {
  const scanId = scan.id
  view.showFlip(true)
  flipTimer = setTimeout(() => {
    view.showFlip(false)
    if (scan.id === scanId) dispatch({ type: 'flipped' })
  }, FLIP_MS)
}

/** Run a loop until the next stopLoop(); a failure shows the retry button. */
function startLoop(loop) {
  loopId += 1
  const id = loopId
  const isCurrent = () => id === loopId
  loop(isCurrent).catch(() => {
    if (!isCurrent()) return
    view.showHint('failed', flow.step)
    view.showButtons({ retry: true, skip: flow.step === 'front' || flow.step === 'pageNames' })
  })
}

function stopLoop() {
  loopId += 1
}

// ---- the code-line side ----

/**
 * The votes after another reading whose check digits passed, each with a copy of its frame. A reading of another
 * document starts them again (its frames are released).
 * @param {ReadonlyArray<Vote>} votes
 * @param {import('./reader.js').PlacedResult} reading
 * @param {HTMLCanvasElement} frame
 * @returns {ReadonlyArray<Vote>}
 */
function addVote(votes, reading, frame) {
  const kept = votes.length > 0 && sameDocument(votes[0].reading, reading) ? votes : []
  if (kept !== votes) votes.forEach((vote) => releaseCanvas(vote.frame))
  return Object.freeze([...kept, Object.freeze({ reading, frame: copyCanvas(frame) })])
}

/** Capture the reading the name vote chose, from its own frame, with how the vote went. */
function captureVoted(votes, { reading, agreed, frames }) {
  const chosen = votes.find((vote) => vote.reading === reading)
  captureCodeLines(chosen.frame, reading, { frames, agreed, lines: votes.map((vote) => vote.reading.nameLineAsRead) })
}

/**
 * Read the code lines frame after frame. Frames whose check digits pass are kept until they agree on the name (no
 * check digit covers it, see name-votes.js); the reads in between take turns between VOTE_CHAR_HEIGHTS.
 */
async function codeLineLoop(isCurrent) {
  await getOcrWorker(showReaderProgress)
  readerReady = true
  const stepStarted = now()
  let failedReads = 0
  /** @type {ReadonlyArray<Vote>} */
  let votes = []
  let votingSince = 0
  let votingReads = 0
  try {
    while (isCurrent()) {
      const frame = grabFrame()
      if (!frame) {
        await sleep(IDLE_MS)
        continue
      }
      const look = lookAtFrame(frame)
      update(scan.id, { backFrames: scan.backFrames + 1, frameSize: { width: frame.width, height: frame.height } })
      if (!look.geometry) failedReads = 0
      const hint = mrzHint({ ...look, band: look.geometry, failedReads })
      view.showHint(votes.length > 0 && hint === 'read' ? 'confirm' : hint, flow.step)
      view.setGuide(isReadable(look.geometry) ? 'ready' : 'searching')
      if (now() - stepStarted > SHUTTER_AFTER_MS) view.showButtons({ shutter: true })
      if (isReadable(look.geometry)) {
        const charHeight = VOTE_CHAR_HEIGHTS[votingReads % VOTE_CHAR_HEIGHTS.length]
        const reading = await guarded(readBand(frame, look.band, failedReads % 2 === 1, charHeight))
        if (!isCurrent()) return
        if (reading && reading.valid) {
          if (votes.length === 0) votingSince = now()
          votes = addVote(votes, reading, frame)
        } else {
          failedReads += 1
        }
        if (votes.length > 0) votingReads += 1
      } else {
        await sleep(IDLE_MS)
        if (!isCurrent()) return
      }
      // Also while the card is away: once the vote's time is up, what was read is captured.
      const decision = nameDecision(votes.map((vote) => vote.reading), now() - votingSince)
      if (decision) {
        captureVoted(votes, decision)
        return
      }
    }
  } finally {
    // captureCodeLines has made its own copy of the frame it keeps
    votes.forEach((vote) => releaseCanvas(vote.frame))
  }
}

/** The "take the photo now" button: the full multi-stage read of reader.js on the current frame. */
async function manualCapture() {
  const grabbed = grabFrame()
  if (!grabbed || !onCodeLineStep()) return
  const scanId = scan.id
  const stillHere = () => scan.id === scanId && onCodeLineStep()
  const frame = copyCanvas(grabbed)
  stopLoop()
  view.showButtons({})
  view.showHint('manual', flow.step)
  try {
    const { best } = await guarded(readMrz(frame, () => {}))
    const chosen = stillHere() && best && best.valid ? best : null
    if (chosen) {
      update(scanId, { manual: true })
      captureCodeLines(frame, chosen, { frames: 1, agreed: false, lines: [chosen.nameLineAsRead] })
    }
    // The read has finished with the copy, and captureCodeLines made its own. (Not after a timeout: a hung read may
    // still be using it.)
    releaseCanvas(frame)
    if (chosen || !stillHere()) return
    view.showHint('manualFailed', flow.step)
    await sleep(1500)
    if (stillHere()) startLoop(codeLineLoop)
  } catch {
    if (!stillHere()) return
    view.showHint('failed', flow.step)
    view.showButtons({ retry: true })
  }
}

/**
 * Keep the reading, start the date-of-issue read on the captured frame in the background, move on.
 * @param {HTMLCanvasElement} frame the frame `reading` came from
 * @param {import('./reader.js').PlacedResult} reading
 * @param {import('./name-votes.js').NameVotes} nameVotes
 */
function captureCodeLines(frame, reading, nameVotes) {
  stopLoop()
  vibrate()
  view.setGuide('success')
  view.showButtons({})
  const scanId = scan.id
  const captured = copyCanvas(frame)
  const esti = toEstiFields(reading, { today: scan.today })
  update(scanId, { mrz: reading, esti, backMs: Math.round(now() - scan.startedAt), nameVotes })
  if (issueDateMode(reading, esti) === 'read') {
    const context = issueDateContext(reading, esti, scan.today)
    const failed = { issue: { date: '', status: 'none', warnings: [] }, outcome: 'error', passes: 0, ms: null }
    backIssueTask = readIssueDate(captured, reading, context, () => scan.id === scanId)
      .catch(() => failed)
      .then((result) => {
        update(scanId, { backIssue: result, backIssueDone: true })
        if (flow.step === 'review' && scan.id === scanId) showReview()
      })
  } else {
    backIssueTask = Promise.resolve()
    update(scanId, { backIssueDone: true })
  }
  setTimeout(() => {
    if (scan.id === scanId) dispatch({ type: 'mrzRead', format: reading.format, bulgarian: esti.needsCyrillicNames })
  }, SUCCESS_MS)
}

// ---- the front (or a Bulgarian passport page, read again for its Cyrillic names) ----

/** Is a date of issue still wanted from the front? While the back's read is running, assume so. */
function issueStillNeeded() {
  if (!scan.esti || scan.esti.issueDateRequired === false || !scan.mrz.valid) return false
  return !(scan.backIssue && scan.backIssue.outcome === 'verified')
}

async function frontLoop(isCurrent) {
  const onPage = flow.step === 'pageNames'
  const script = flow.bulgarian ? 'cyrillic' : 'latin'
  const model = script === 'cyrillic' ? 'bul' : 'eng'
  const tokens = mrzNameTokens(scan.mrz)
  const progressTokens = script === 'cyrillic' ? [...new Set([...tokens.last, ...tokens.given])] : tokens.last
  const skipTimer = setTimeout(() => {
    if (isCurrent()) view.showButtons({ skip: true })
  }, FRONT_LIMITS.skipAfterMs)
  try {
    view.showNameChips({ tokens: progressTokens, confirmed: {} })
    view.showHint('preparing', flow.step)
    await withHardStop(backIssueTask, READ_WATCHDOG_MS, null)
    if (!isCurrent()) return
    const ready = await guarded(prepareModel(model, ISSUE_LIMITS.modelReadyMs))
    if (!isCurrent()) return
    if (ready !== 'ready') throw new Error(`Text model ${ready}`)
    await readFront(isCurrent, { onPage, script, model, tokens, progressTokens })
  } finally {
    clearTimeout(skipTimer)
  }
}

/** The front's frame loop, once its model is ready: the passport-page time limit counts from here. */
async function readFront(isCurrent, { onPage, script, model, tokens, progressTokens }) {
  const readingStarted = now()
  const context = { ...issueDateContext(scan.mrz, scan.esti, scan.today), expiryPrinted: true }
  let sightings = {}
  // Cyrillic words a letter or two from a code-line name: they may correct a misread one (see names.js)
  let nearSightings = {}
  let dateReads = []
  let failedReads = 0
  let framesSinceNames = 0
  let frameIndex = 0
  while (isCurrent()) {
    if (onPage && now() - readingStarted > FRONT_LIMITS.pageNamesMs) return finishFront(false)
    const frame = grabFrame()
    if (!frame) {
      await sleep(IDLE_MS)
      continue
    }
    const light = frameLight(frame)
    view.showHint(surfaceHint({ ...light, failedReads }), flow.step)
    if (light.brightness < GUIDE_LIMITS.darkBelow) {
      await sleep(IDLE_MS)
      continue
    }
    const { words, dates } = await guarded(readFrontFrame(frame, model, frameIndex, onPage ? 'page' : 'card'))
    if (!isCurrent()) return
    frameIndex += 1
    const matches = matchNames(words, tokens, script)
    const near = script === 'cyrillic' ? nearMatches(words, tokens, matches) : []
    sightings = addSightings(sightings, matches)
    nearSightings = addSightings(nearSightings, near)
    dateReads = [...dateReads, dates]
    const names = nameVerdict(sightings, tokens, script, nearSightings)
    const frontIssue = pickIssueDate(dateReads, context)
    failedReads = matches.length + near.length > 0 ? 0 : failedReads + 1
    framesSinceNames = names.status === 'verified' ? framesSinceNames + 1 : 0
    update(scan.id, { names, frontIssue, frontFrames: frameIndex })
    view.showNameChips({ tokens: progressTokens, confirmed: names.confirmed, corrected: names.corrected })
    const done = frontComplete({ script, nameStatus: names.status, issueNeeded: issueStillNeeded(), frontIssue: frontIssue.status, framesSinceNames })
    if (done) return finishFront(true)
  }
}

function finishFront(success) {
  stopLoop()
  view.showButtons({})
  update(scan.id, { frontMs: Math.round(now() - scan.startedAt) })
  if (!success) {
    dispatch({ type: 'frontDone' })
    return
  }
  vibrate()
  view.setGuide('success')
  const scanId = scan.id
  setTimeout(() => {
    if (scan.id === scanId) dispatch({ type: 'frontDone' })
  }, SUCCESS_MS)
}

// ---- review and stats ----

function showReview() {
  const { mrz, esti, names } = scan
  if (!mrz) return
  const issueMode = issueDateMode(mrz, esti)
  const issue = issueMode === 'read' && scan.backIssueDone ? combineIssue(scan.backIssue, scan.frontIssue) : null
  view.renderReview({
    esti, mrz, doc: flow.doc, tokens: mrzNameTokens(mrz), names, frontSkipped: scan.frontSkipped, issueMode, issue,
    nameVotes: scan.nameVotes,
  })
  view.showScreen('review')
  lastStats = statsOf(issueMode, issue)
  $('send').disabled = scan.statsSent
}

function namesOutcome() {
  if (scan.frontSkipped) return 'skipped'
  if (!scan.names) return flow.doc === 'passport' && !flow.bulgarian ? 'notNeeded' : 'none'
  return scan.names.status
}

/** Anonymous stats only: no names, numbers, dates or images. */
function statsOf(issueMode, issue) {
  const { mrz, esti } = scan
  return {
    mode: 'live',
    userAgent: navigator.userAgent,
    photo: scan.frameSize && { ...scan.frameSize, type: 'video/frame' },
    initMs: null,
    totalMs: Math.round(scan.frontMs ?? scan.backMs ?? 0),
    result: { format: mrz.format, valid: mrz.valid, invalidFields: mrz.invalidFields },
    documentType: esti.IdentityDocumentTypeCode,
    bulgarian: esti.needsCyrillicNames,
    warningCount: esti.warnings.length,
    attempts: [],
    issueDate: { status: issueMode === 'read' ? (issue ? issue.status : 'pending') : issueMode, ms: scan.backIssue ? scan.backIssue.ms : null, passes: scan.backIssue ? scan.backIssue.passes : null },
    live: {
      doc: flow.doc,
      camera: scan.cameraSize || { width: null, height: null },
      backMs: scan.backMs,
      frontMs: scan.frontMs,
      backFrames: scan.backFrames,
      frontFrames: scan.frontFrames,
      manual: scan.manual,
      names: namesOutcome(),
      issueSource: issue ? issue.source : 'none',
      nameFrames: scan.nameVotes ? scan.nameVotes.frames : null,
      nameAgreed: Boolean(scan.nameVotes && scan.nameVotes.agreed),
      namesCorrected: scan.names ? Object.keys(scan.names.corrected).length : 0,
    },
  }
}

async function sendStats() {
  if (!lastStats || scan.statsSent) return
  const scanId = scan.id
  $('send').disabled = true
  try {
    const payload = { ...lastStats, documentKind: $('kind').value, light: $('light').value }
    const response = await fetch('/stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    if (response.ok) update(scanId, { statsSent: true })
    else $('send').disabled = false
    view.setStatus(response.ok ? 'Anonymous stats sent. Thank you!' : `Could not send stats (${response.status}).`)
  } catch {
    view.setStatus('Could not send stats (no connection to the test server).')
    $('send').disabled = false
  }
}

// ---- camera ----

function closeCamera() {
  stopCamera(camera, video)
  camera = null
  torchOn = false
}

async function begin(doc) {
  const unavailable = cameraUnavailable()
  view.showCameraProblem(unavailable)
  if (unavailable) return
  startId += 1
  const attempt = startId
  const isWanted = () => attempt === startId
  scan = newScan()
  flow = INITIAL_FLOW
  view.setStatus('')
  view.showStep({ step: doc === 'id' ? 'back' : 'page', doc, bulgarian: false })
  view.showScreen('scanner')
  view.showHint('starting', 'back')
  getOcrWorker(showReaderProgress).then(() => { readerReady = true }, () => {})
  try {
    camera = await startCamera(video, isWanted)
  } catch (error) {
    if (!isWanted() || (error && error.name === 'CancelledError')) return
    view.showScreen('intro')
    view.showCameraProblem(cameraProblem(error))
    return
  }
  const scanId = scan.id
  camera.track.addEventListener('ended', () => {
    if (scan.id !== scanId || !camera) return
    restart()
    view.showCameraProblem('stopped')
  })
  update(scanId, { cameraSize: camera.size })
  view.showTorch(camera.hasTorch)
  view.showHint('find', doc === 'id' ? 'back' : 'page')
  dispatch({ type: 'choose', doc })
}

async function toggleTorch() {
  if (!camera) return
  try {
    await setTorch(camera, !torchOn)
    torchOn = !torchOn
    view.setTorchPressed(torchOn)
  } catch {
    view.showTorch(false)
  }
}

/** Leaving the page or the app ends the scan: the camera is switched off, and coming back starts over. */
function leave() {
  if (camera || flow.step !== 'choose') {
    if (flow.step !== 'review') restart()
    else closeCamera()
  }
}

for (const button of document.querySelectorAll('.choice')) {
  button.addEventListener('click', () => {
    begin(button.dataset.doc)
  })
}
$('close').addEventListener('click', restart)
$('again').addEventListener('click', restart)
$('shutter').addEventListener('click', () => {
  manualCapture()
})
$('skip').addEventListener('click', () => {
  update(scan.id, { frontSkipped: true })
  stopLoop()
  dispatch({ type: 'skip' })
})
$('retry').addEventListener('click', () => enterStep(flow))
$('torch').addEventListener('click', () => {
  toggleTorch()
})
$('send').addEventListener('click', () => {
  sendStats()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') leave()
})
window.addEventListener('pagehide', leave)
