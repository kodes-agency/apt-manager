// The live scanner: the camera opens in the page, the guide frame and hints lead the guest, and the code lines are
// captured by themselves once they read (the back of an ID card, or the photo page of a passport). Nothing else is
// read; the date of issue is worked out from the expiry date in the code lines. Frames are drawn into canvases in
// memory, read, and wiped; nothing is uploaded or kept. The screen (React) gives the video element and where the
// guide frame is, and renders the state this reports. Browser-only.
//
// This file puts the scanner together and holds its life (start, capture, close). The state, the flow's step and the
// session are in scanner-state.ts, the camera in scanner-camera.ts, the reader's loading and watchdog in
// scanner-reader.ts, and the reads themselves in scanner-reads.ts.
import { cameraUnavailable } from './camera'
import type { CameraProblem } from './camera'
import type { FlowDocument } from './flow'
import { createScannerCamera } from './scanner-camera'
import type { GuideBox, ScannerCamera } from './scanner-camera'
import { createScannerReader } from './scanner-reader'
import type { ScannerReader } from './scanner-reader'
import { codeLineLoop, createLoopRunner, manualCapture } from './scanner-reads'
import type { ReadSteps } from './scanner-reads'
import { IDLE_STATE, createScannerStatus } from './scanner-state'
import type { ScannerState, ScannerStatus } from './scanner-state'
import { scanResultOf } from './scan-result'
import type { ScanResult } from './scan-result'
import type { IsoDate, ParsedMrz } from './types'

export { cameraUnavailable }
// For the check-in page's tests: what a reading gives the form.
export { scanResultOf }
export type { CameraProblem, GuideBox }
export type { ScanHint, ScannerState } from './scanner-state'

// The green frame shows this long before the scanner closes.
const SUCCESS_MS = 650
const VIBRATE_MS = 40

// The capture's state: the green frame, and no buttons while the scanner closes.
const CAPTURED: Partial<ScannerState> = Object.freeze({
  step: 'done',
  guide: 'success',
  canShutter: false,
  canRetry: false,
})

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

/** What a reading gives the form, or null when it cannot be turned into a result. */
function resultOf(
  reading: ParsedMrz,
  today: IsoDate,
  nameAgreed: boolean,
): ScanResult | null {
  try {
    return scanResultOf(reading, { today, nameAgreed })
  } catch {
    return null
  }
}

function buzz(): void {
  if (typeof navigator.vibrate === 'function') navigator.vibrate(VIBRATE_MS)
}

/** The parts of the scanner its start uses. */
interface StartParts {
  readonly status: ScannerStatus
  readonly camera: ScannerCamera
  readonly reader: ScannerReader
  readonly close: () => void
  readonly fail: (problem: CameraProblem | 'stopped') => void
}

/** Open the camera for `doc` and start reading; a camera that cannot start (or stops later) closes the scanner. */
async function startScanner(
  { status, camera, reader, close, fail }: StartParts,
  startReading: () => void,
  doc: FlowDocument,
): Promise<void> {
  close()
  const unavailable = cameraUnavailable()
  if (unavailable) {
    fail(unavailable)
    return
  }
  const isWanted = status.session()
  status.set({ ...IDLE_STATE, step: 'starting', doc })
  // The reader loads while the guest answers the camera prompt.
  reader.prepare().catch(() => undefined)
  const started = await camera.open(isWanted)
  if (started === null) return
  if (typeof started === 'string') {
    fail(started)
    return
  }
  started.track.addEventListener('ended', () => {
    if (isWanted() && camera.isOpen()) fail('stopped')
  })
  status.begin(doc)
  status.set({
    step: 'scanning',
    hint: reader.isReady() ? 'find' : 'preparing',
    torch: started.hasTorch ? 'off' : 'none',
  })
  startReading()
}

export function createLiveScanner(options: LiveScannerOptions): LiveScanner {
  const status = createScannerStatus(options.onState)
  const camera = createScannerCamera(options.video, options.guideBox)
  const reader = createScannerReader((progress) =>
    status.set({ hint: 'preparing', progress }),
  )
  const loops = createLoopRunner(() =>
    status.set({ hint: 'failed', canRetry: true, canShutter: false }),
  )
  const steps: ReadSteps = {
    reader,
    grabFrame: camera.grabFrame,
    setState: status.set,
    capture,
  }
  const readLoop = (isCurrent: () => boolean) => codeLineLoop(steps, isCurrent)

  function capture(reading: ParsedMrz, nameAgreed: boolean): boolean {
    const result = resultOf(reading, options.today, nameAgreed)
    if (result === null) return false
    loops.stop()
    buzz()
    status.advance({ type: 'mrzRead', format: reading.format })
    status.set(CAPTURED)
    const sameSession = status.session()
    setTimeout(() => {
      if (!sameSession()) return
      camera.close()
      options.onCaptured(result)
    }, SUCCESS_MS)
    return true
  }

  function close(): void {
    status.end()
    loops.stop()
    camera.close()
  }

  function fail(problem: CameraProblem | 'stopped'): void {
    close()
    options.onProblem(problem)
  }

  return {
    start: (doc) =>
      startScanner(
        { status, camera, reader, close, fail },
        () => loops.start(readLoop),
        doc,
      ),
    close,
    shutter: () => {
      const isWanted = status.session()
      void manualCapture(steps, {
        stillHere: () => isWanted() && status.onCodeLineStep(),
        stopLoop: loops.stop,
        restartLoop: () => loops.start(readLoop),
      })
    },
    retry: () => {
      if (!status.onCodeLineStep()) return
      status.set({ hint: 'preparing', canRetry: false })
      loops.start(readLoop)
    },
    toggleTorch: () => {
      void camera.toggleTorch().then((torch) => {
        if (torch !== null) status.set({ torch })
      })
    },
  }
}
