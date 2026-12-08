// The live scanner: the camera opens in the page, the guide frame and hints lead the guest, and the code lines are
// captured by themselves once they read (the back of an ID card, or the photo page of a passport). Nothing else is
// read; the date of issue is worked out from the expiry date in the code lines. Frames are drawn into canvases in
// memory, read, and wiped; nothing is uploaded or kept. The screen (React) gives the video element and where the
// guide frame is, and renders the state this reports. Browser-only.
import {
  cameraProblem,
  cameraUnavailable,
  grabRegion,
  setTorch,
  startCamera,
  stopCamera,
} from './camera'
import type { Camera, CameraProblem } from './camera'
import { INITIAL_FLOW, nextFlow } from './flow'
import type { Flow, FlowDocument } from './flow'
import { guideToVideo, isReadable, mrzHint } from './guide'
import type { Hint, Size } from './guide'
import { withHardStop } from './hard-stop'
import { copyCanvas, releaseCanvas } from './image'
import { VOTE_CHAR_HEIGHTS, lookAtFrame, readBand } from './live'
import { prepareMrzParser } from './mrz-parser'
import { addReading, nameDecision } from './name-votes'
import { prepareOcr, resetOcr } from './ocr'
import type { OcrProgress } from './ocr'
import { readMrz } from './reader'
import { scanResultOf } from './scan-result'
import type { ScanResult } from './scan-result'
import type { IsoDate, ParsedMrz } from './types'

export { cameraUnavailable }
// For the check-in page's tests: what a reading gives the form.
export { scanResultOf }
export type { CameraProblem }

// Share of the guide's size added around it when copying the frame: a document held a little off still fits.
const GUIDE_MARGIN = 0.08
const IDLE_MS = 120
// After this long without a capture, the "take the photo now" button shows.
const SHUTTER_AFTER_MS = 8000
// The green frame shows this long before the scanner closes.
const SUCCESS_MS = 650
const VIBRATE_MS = 40
const MANUAL_FAILED_MS = 1500
// A single OCR read that takes longer than this has hung (a worker the browser killed, a stalled download).
const READ_WATCHDOG_MS = 20_000
// Loading the reader (about 2.8 MB the first time, then cached) that takes longer than this has stalled.
const LOAD_WATCHDOG_MS = 60_000
const TIMED_OUT = Symbol('timed out')

/** What the hint line says. The guide hints (guide.ts) plus the scanner's own moments. */
export type ScanHint =
  | Hint
  | 'starting'
  | 'preparing'
  | 'confirm'
  | 'manual'
  | 'manualFailed'
  | 'failed'

export interface ScannerState {
  /** 'starting': waiting for the camera (and the permission prompt). 'done': captured, closing. */
  readonly step: 'idle' | 'starting' | 'scanning' | 'done'
  readonly doc: FlowDocument | null
  readonly hint: ScanHint
  /** Loading progress of the reader, 0-100, while the hint is 'preparing'. */
  readonly progress: number | null
  readonly guide: 'searching' | 'ready' | 'success'
  readonly canShutter: boolean
  readonly canRetry: boolean
  readonly torch: 'none' | 'off' | 'on'
}

export interface GuideBox {
  /** The guide frame relative to the video element, in CSS pixels. */
  readonly guide: {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
  }
  /** The video element's size in CSS pixels (the video is drawn with object-fit: cover). */
  readonly viewport: Size
}

export interface LiveScannerOptions {
  readonly video: HTMLVideoElement
  readonly guideBox: () => GuideBox | null
  /** Today's date: decides the century of the birth date and which dates of issue can be. */
  readonly today: IsoDate
  readonly onState: (state: ScannerState) => void
  readonly onCaptured: (result: ScanResult) => void
  /** The camera could not start, or stopped: the scanner has closed itself. */
  readonly onProblem: (problem: CameraProblem | 'stopped') => void
}

export interface LiveScanner {
  start: (doc: FlowDocument) => Promise<void>
  /** Stop everything: the camera goes off and late work is dropped. Safe to call more than once. */
  close: () => void
  /** The "take the photo now" button: the full read of the current frame. */
  shutter: () => void
  retry: () => void
  toggleTorch: () => void
}

const IDLE_STATE: ScannerState = Object.freeze({
  step: 'idle',
  doc: null,
  hint: 'starting',
  progress: null,
  guide: 'searching',
  canShutter: false,
  canRetry: false,
  torch: 'none',
})

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
const now = () => performance.now()

class TimeoutError extends Error {
  override name = 'TimeoutError'
}

export function createLiveScanner(options: LiveScannerOptions): LiveScanner {
  const { video, today } = options
  // The camera frame under the guide, redrawn for every frame and wiped when the scanner closes.
  const frameCanvas = document.createElement('canvas')
  let state = IDLE_STATE
  let flow: Flow = INITIAL_FLOW
  let camera: Camera | null = null
  let torchOn = false
  // Bumped by every loop start and stop: a loop checks it to know it is still the current one.
  let loopId = 0
  // Bumped by every start and close: a camera start that finishes after the guest closed the scanner is dropped.
  let sessionId = 0
  let readerReady = false

  function setState(changes: Partial<ScannerState>): void {
    state = Object.freeze({ ...state, ...changes })
    options.onState(state)
  }
  const onCodeLineStep = () => flow.step === 'back' || flow.step === 'page'

  function showProgress({ status, progress }: OcrProgress): void {
    if (!readerReady && /load|initializ/i.test(status))
      setState({ hint: 'preparing', progress: Math.round(progress * 100) })
  }

  /** The reader's two parts: the OCR engine with its model, and the MRZ parser. */
  function prepareReader(): Promise<void> {
    return Promise.all([prepareOcr(showProgress), prepareMrzParser()]).then(
      () => {
        readerReady = true
      },
    )
  }

  /**
   * OCR work with a watchdog: work that hangs throws away the OCR worker and fails the loop (Retry shows). After a
   * timeout the hung work may still hold its canvas.
   */
  async function guarded<T>(work: Promise<T>, ms = READ_WATCHDOG_MS) {
    const result = await withHardStop<T | typeof TIMED_OUT>(work, ms, TIMED_OUT)
    if (result === TIMED_OUT) {
      resetOcr()
      readerReady = false
      throw new TimeoutError('OCR timed out')
    }
    return result
  }

  /** The area under the guide in the current video frame (in the shared frame canvas), or null before the video runs. */
  function grabFrame(): HTMLCanvasElement | null {
    const box = options.guideBox()
    if (!video.videoWidth || box === null) return null
    const region = guideToVideo(
      box.guide,
      box.viewport,
      { width: video.videoWidth, height: video.videoHeight },
      GUIDE_MARGIN,
    )
    return region.width > 1 && region.height > 1
      ? grabRegion(video, region, frameCanvas)
      : null
  }

  function stopLoop(): void {
    loopId += 1
  }

  /** Run a loop until the next stopLoop(); a failure shows the retry button. */
  function startLoop(loop: (isCurrent: () => boolean) => Promise<void>) {
    loopId += 1
    const id = loopId
    const isCurrent = () => id === loopId
    loop(isCurrent).catch(() => {
      if (!isCurrent()) return
      setState({ hint: 'failed', canRetry: true, canShutter: false })
    })
  }

  function closeCamera(): void {
    stopCamera(camera, video)
    camera = null
    torchOn = false
    releaseCanvas(frameCanvas)
  }

  /**
   * Keep the reading: the camera goes off, and the result goes to the form. False, with nothing changed, when the
   * reading cannot be turned into a result (MR-2): the caller treats it as an unreadable one and keeps scanning.
   */
  function capture(reading: ParsedMrz, nameAgreed: boolean): boolean {
    let result: ScanResult
    try {
      result = scanResultOf(reading, { today, nameAgreed })
    } catch {
      return false
    }
    stopLoop()
    if (typeof navigator.vibrate === 'function') navigator.vibrate(VIBRATE_MS)
    flow = nextFlow(flow, { type: 'mrzRead', format: reading.format })
    setState({
      step: 'done',
      guide: 'success',
      canShutter: false,
      canRetry: false,
    })
    const session = sessionId
    setTimeout(() => {
      if (session !== sessionId) return
      closeCamera()
      options.onCaptured(result)
    }, SUCCESS_MS)
    return true
  }

  /**
   * Read the code lines frame after frame. Readings whose check digits pass are kept until they agree on the name
   * (no check digit covers it, see name-votes.ts); the reads in between take turns between VOTE_CHAR_HEIGHTS.
   */
  async function codeLineLoop(isCurrent: () => boolean): Promise<void> {
    await guarded(prepareReader(), LOAD_WATCHDOG_MS)
    if (!isCurrent()) return
    setState({ hint: 'find', progress: null })
    const stepStarted = now()
    let failedReads = 0
    let readings: readonly ParsedMrz[] = []
    let votingSince = 0
    let votingReads = 0
    while (isCurrent()) {
      const frame = grabFrame()
      if (frame === null) {
        await sleep(IDLE_MS)
        continue
      }
      const look = lookAtFrame(frame)
      if (!look.geometry) failedReads = 0
      const hint = mrzHint({ ...look, band: look.geometry, failedReads })
      setState({
        hint: readings.length > 0 && hint === 'read' ? 'confirm' : hint,
        guide: isReadable(look.geometry) ? 'ready' : 'searching',
        canShutter: now() - stepStarted > SHUTTER_AFTER_MS,
      })
      if (look.band && isReadable(look.geometry)) {
        const charHeight =
          VOTE_CHAR_HEIGHTS[votingReads % VOTE_CHAR_HEIGHTS.length]
        const reading = await guarded(
          readBand(frame, look.band, failedReads % 2 === 1, charHeight),
        )
        if (!isCurrent()) return
        if (reading?.valid) {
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
        if (capture(decision.reading, decision.agreed)) return
        readings = []
        votingReads = 0
      }
    }
  }

  async function manualCapture(): Promise<void> {
    const grabbed = grabFrame()
    if (grabbed === null || !onCodeLineStep()) return
    const session = sessionId
    const stillHere = () => session === sessionId && onCodeLineStep()
    const frame = copyCanvas(grabbed)
    stopLoop()
    setState({ hint: 'manual', canShutter: false, canRetry: false })
    try {
      const best = await guarded(readMrz(frame))
      // The read has finished with the copy. (Not after a timeout: a hung read may still be using it.)
      releaseCanvas(frame)
      if (!stillHere()) return
      if (best?.valid && capture(best, false)) return
      setState({ hint: 'manualFailed' })
      await sleep(MANUAL_FAILED_MS)
      if (stillHere()) startLoop(codeLineLoop)
    } catch (error) {
      if (!(error instanceof TimeoutError)) releaseCanvas(frame)
      if (!stillHere()) return
      setState({ hint: 'failed', canRetry: true })
    }
  }

  function close(): void {
    sessionId += 1
    stopLoop()
    closeCamera()
    flow = INITIAL_FLOW
    state = IDLE_STATE
  }

  function fail(problem: CameraProblem | 'stopped'): void {
    close()
    options.onProblem(problem)
  }

  async function start(doc: FlowDocument): Promise<void> {
    close()
    const unavailable = cameraUnavailable()
    if (unavailable) {
      fail(unavailable)
      return
    }
    const session = sessionId
    const isWanted = () => session === sessionId
    setState({ ...IDLE_STATE, step: 'starting', doc })
    // The reader loads while the guest answers the camera prompt.
    prepareReader().catch(() => undefined)
    let started: Camera
    try {
      started = await startCamera(video, isWanted)
    } catch (error) {
      if (
        !isWanted() ||
        (error instanceof Error && error.name === 'CancelledError')
      )
        return
      fail(cameraProblem(error))
      return
    }
    camera = started
    started.track.addEventListener('ended', () => {
      if (session === sessionId && camera) fail('stopped')
    })
    flow = nextFlow(INITIAL_FLOW, { type: 'choose', doc })
    setState({
      step: 'scanning',
      hint: readerReady ? 'find' : 'preparing',
      torch: started.hasTorch ? 'off' : 'none',
    })
    startLoop(codeLineLoop)
  }

  async function toggleTorch(): Promise<void> {
    if (!camera) return
    try {
      await setTorch(camera, !torchOn)
      torchOn = !torchOn
      setState({ torch: torchOn ? 'on' : 'off' })
    } catch {
      setState({ torch: 'none' })
    }
  }

  return {
    start,
    close,
    shutter: () => {
      void manualCapture()
    },
    retry: () => {
      if (!onCodeLineStep()) return
      setState({ hint: 'preparing', canRetry: false })
      startLoop(codeLineLoop)
    },
    toggleTorch: () => {
      void toggleTorch()
    },
  }
}
