// Live scanner controller: the camera opens in the page, the guide frame and hints lead the guest, and the code lines
// are captured by themselves once they read: on the back of an ID card or the photo page of a passport. Nothing else
// is read; the date of issue is worked out from the expiry date in the code lines (issue-date.js). Nothing leaves the
// phone except the anonymous test stats the tester chooses to send.
import { cameraProblem, cameraUnavailable, grabRegion, setTorch, startCamera, stopCamera } from './camera.js'
import { INITIAL_FLOW, nextFlow } from './flow.js'
import { guideToVideo, isReadable, mrzHint } from './guide.js'
import { withHardStop } from './hard-stop.js'
import { copyCanvas, releaseCanvas } from './image.js'
import { issueDateOf } from './issue-date.js'
import { VOTE_CHAR_HEIGHTS, lookAtFrame, readBand } from './live.js'
import { addReading, nameDecision } from './name-votes.js'
import { getOcrWorker, resetOcr } from './ocr.js'
import { localIsoDate, toEstiFields } from './pipeline.js'
import { readMrz } from './reader.js'
import * as view from './scanner-view.js'

// Share of the guide's size added around it when copying the frame: a document held a little off still fits.
const GUIDE_MARGIN = 0.08
const IDLE_MS = 120
const SHUTTER_AFTER_MS = 8000
const SUCCESS_MS = 650
const VIBRATE_MS = 40
// A single OCR read that takes longer than this has hung (a worker the browser killed, a stalled download).
const READ_WATCHDOG_MS = 20000
// Loading the reader (about 2.8 MB the first time, then cached) that takes longer than this has stalled.
const LOAD_WATCHDOG_MS = 60000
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
 *   cameraSize: { width: number, height: number } | null, backMs: number | null, backFrames: number, manual: boolean,
 *   statsSent: boolean, nameVotes: import('./name-votes.js').NameVotes | null }} Scan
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
/** @type {Readonly<Scan>} */
let scan = newScan()
let lastStats = null

/** @returns {Readonly<Scan>} */
function newScan() {
  scanCount += 1
  return Object.freeze({
    id: scanCount, startedAt: now(), mrz: null, esti: null, today: localIsoDate(), frameSize: null,
    cameraSize: null, backMs: null, backFrames: 0, manual: false, statsSent: false, nameVotes: null,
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

/**
 * OCR work with a watchdog: work that hangs throws away the OCR worker and fails the loop (Retry shows). The error is
 * a 'TimeoutError', after which the hung work may still hold its canvas.
 */
async function guarded(work, ms = READ_WATCHDOG_MS) {
  const result = await withHardStop(work, ms, TIMED_OUT)
  if (result === TIMED_OUT) {
    resetOcr()
    readerReady = false
    throw Object.assign(new Error('OCR timed out'), { name: 'TimeoutError' })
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
  scan = newScan()
  flow = INITIAL_FLOW
  enterStep(flow)
}

/** Run a loop until the next stopLoop(); a failure shows the retry button. */
function startLoop(loop) {
  loopId += 1
  const id = loopId
  const isCurrent = () => id === loopId
  loop(isCurrent).catch(() => {
    if (!isCurrent()) return
    view.showHint('failed', flow.step)
    view.showButtons({ retry: true })
  })
}

function stopLoop() {
  loopId += 1
}

// ---- the code lines ----

/** Capture the reading the name vote chose, with how the vote went. */
function captureVoted(readings, { reading, agreed, frames }) {
  captureCodeLines(reading, { frames, agreed, lines: readings.map((each) => each.nameLineAsRead) })
}

/**
 * Read the code lines frame after frame. Readings whose check digits pass are kept until they agree on the name (no
 * check digit covers it, see name-votes.js); the reads in between take turns between VOTE_CHAR_HEIGHTS.
 */
async function codeLineLoop(isCurrent) {
  await guarded(getOcrWorker(showReaderProgress), LOAD_WATCHDOG_MS)
  readerReady = true
  const stepStarted = now()
  let failedReads = 0
  /** @type {ReadonlyArray<import('./reader.js').PlacedResult>} */
  let readings = []
  let votingSince = 0
  let votingReads = 0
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
    view.showHint(readings.length > 0 && hint === 'read' ? 'confirm' : hint, flow.step)
    view.setGuide(isReadable(look.geometry) ? 'ready' : 'searching')
    if (now() - stepStarted > SHUTTER_AFTER_MS) view.showButtons({ shutter: true })
    if (isReadable(look.geometry)) {
      const charHeight = VOTE_CHAR_HEIGHTS[votingReads % VOTE_CHAR_HEIGHTS.length]
      const reading = await guarded(readBand(frame, look.band, failedReads % 2 === 1, charHeight))
      if (!isCurrent()) return
      if (reading && reading.valid) {
        if (readings.length === 0) votingSince = now()
        readings = addReading(readings, reading)
      } else {
        failedReads += 1
      }
      if (readings.length > 0) votingReads += 1
    } else {
      await sleep(IDLE_MS)
      if (!isCurrent()) return
    }
    // Also while the card is away: once the vote's time is up, what was read is captured.
    const decision = nameDecision(readings, now() - votingSince)
    if (decision) {
      captureVoted(readings, decision)
      return
    }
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
      captureCodeLines(chosen, { frames: 1, agreed: false, lines: [chosen.nameLineAsRead] })
    }
    // The read has finished with the copy. (Not after a timeout: a hung read may still be using it.)
    releaseCanvas(frame)
    if (chosen || !stillHere()) return
    view.showHint('manualFailed', flow.step)
    await sleep(1500)
    if (stillHere()) startLoop(codeLineLoop)
  } catch (error) {
    if (!(error && error.name === 'TimeoutError')) releaseCanvas(frame)
    if (!stillHere()) return
    view.showHint('failed', flow.step)
    view.showButtons({ retry: true })
  }
}

/**
 * Keep the reading and move on to the review.
 * @param {import('./reader.js').PlacedResult} reading
 * @param {import('./name-votes.js').NameVotes} nameVotes
 */
function captureCodeLines(reading, nameVotes) {
  stopLoop()
  vibrate()
  view.setGuide('success')
  view.showButtons({})
  const scanId = scan.id
  const esti = toEstiFields(reading, { today: scan.today })
  update(scanId, { mrz: reading, esti, backMs: Math.round(now() - scan.startedAt), nameVotes })
  setTimeout(() => {
    if (scan.id === scanId) dispatch({ type: 'mrzRead', format: reading.format })
  }, SUCCESS_MS)
}

// ---- review and stats ----

function showReview() {
  const { mrz, esti } = scan
  if (!mrz) return
  const issue = issueDateOf(mrz, esti, scan.today)
  view.renderReview({ esti, mrz, doc: flow.doc, issue, nameVotes: scan.nameVotes })
  view.showScreen('review')
  lastStats = statsOf(issue)
  $('send').disabled = scan.statsSent
}

/**
 * Anonymous stats only: no names, numbers, dates or images.
 * @param {import('./issue-date.js').IssueDate} issue
 */
function statsOf(issue) {
  const { mrz, esti } = scan
  return {
    mode: 'live',
    userAgent: navigator.userAgent,
    photo: scan.frameSize && { ...scan.frameSize, type: 'video/frame' },
    initMs: null,
    totalMs: scan.backMs ?? 0,
    result: { format: mrz.format, valid: mrz.valid, invalidFields: mrz.invalidFields },
    documentType: esti.IdentityDocumentTypeCode,
    bulgarian: esti.needsCyrillicNames,
    warningCount: esti.warnings.length,
    attempts: [],
    issueDate: { status: issue.status },
    live: {
      doc: flow.doc,
      camera: scan.cameraSize || { width: null, height: null },
      backMs: scan.backMs,
      backFrames: scan.backFrames,
      manual: scan.manual,
      nameFrames: scan.nameVotes ? scan.nameVotes.frames : null,
      nameAgreed: Boolean(scan.nameVotes && scan.nameVotes.agreed),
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
  view.showStep({ step: doc === 'id' ? 'back' : 'page', doc })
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

/**
 * Leaving the page or the app ends the scan: the camera is switched off, and coming back starts over. That includes a
 * camera still starting (the flow is still 'choose' then, with no camera yet): the restart drops it. The review stays.
 */
function leave() {
  if (flow.step === 'review') closeCamera()
  else restart()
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
