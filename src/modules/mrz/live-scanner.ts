// The camera preview provides guidance only. The guest explicitly takes a
// photo before the scanner loads OCR or reads any text.
import { takePhoto } from './detail'
import { releaseCanvas } from './image'
import { mrzHint } from './guide'
import { lookAtFrame } from './live'
import { readPhoto } from './scanner-reads'
import { cameraUnavailable } from './camera'
import type { CameraProblem } from './camera'
import type { FlowDocument } from './flow'
import { createScannerCamera } from './scanner-camera'
import type { GuideBox, ScannerCamera } from './scanner-camera'
import { createScannerReader, LOAD_WATCHDOG_MS } from './scanner-reader'
import { IDLE_STATE, createScannerStatus } from './scanner-state'
import type { ScanHint, ScannerState, ScannerStatus } from './scanner-state'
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
  /** Capture one guided photo, including when retaking a failed shot. */
  shutter: () => void
  toggleTorch: () => void
}

/** What a reading gives the form, or null when it cannot be turned into a result. */
function resultOf(reading: ParsedMrz, today: IsoDate): ScanResult | null {
  try {
    return scanResultOf(reading, { today, nameAgreed: false })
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
  readonly close: () => void
  readonly fail: (problem: CameraProblem | 'stopped') => void
}

/** Open the camera for `doc` and enable the shutter; a camera that cannot start (or stops later) closes the scanner. */
async function startScanner(
  { status, camera, close, fail }: StartParts,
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
    hint: 'find',
    canShutter: true,
    torch: started.hasTorch ? 'off' : 'none',
  })
}

export function createLiveScanner(options: LiveScannerOptions): LiveScanner {
  const status = createScannerStatus(options.onState)
  const camera = createScannerCamera(options.video, options.guideBox)
  let active: HTMLCanvasElement | null = null
  let busy = false
  let timer: ReturnType<typeof setTimeout> | undefined

  // Sample a small preview for positioning only. Do not gate the shutter
  // on detection, as faint strips may be legible only in the full photo.
  function preview() {
    if (!status.onCodeLineStep() || busy) return
    const frame = camera.grabFrame(500)
    if (frame) {
      const look = lookAtFrame(frame)
      releaseCanvas(frame)
      const guidance = mrzHint({
        ...look,
        band: look.geometry,
        lineCount: look.band?.lineCount,
        failedReads: 0,
      })
      // A three-row ID can look sharp and level in a passport guide.
      // Keep the shutter available, but don't signal a correctly framed page.
      const hint =
        guidance === 'read' &&
        status.onPassportPage() &&
        look.band?.lineCount === 3
          ? 'find'
          : guidance
      status.set({
        hint,
        guide: hint === 'read' ? 'ready' : 'searching',
      })
    }
    timer = setTimeout(preview, 500)
  }

  function retake(hint: ScanHint) {
    status.set({
      hint,
      canRetry: true,
      canShutter: false,
      guide: 'searching',
      progress: null,
    })
    timer = setTimeout(preview, 3500)
  }

  async function shutter() {
    if (busy || !status.onCodeLineStep()) return
    clearTimeout(timer)
    busy = true
    const current = status.session()
    let pending = true
    const reader = createScannerReader((progress) => {
      if (current() && pending) status.set({ hint: 'preparing', progress })
    })
    let photo: HTMLCanvasElement | null = null
    try {
      status.set({ hint: 'detail', canRetry: false, canShutter: false })
      const snapshot = camera.grabFrame()
      if (!snapshot) return retake('manualFailed')
      photo = await takePhoto(snapshot, camera.detailFrame, current)
      if (!current()) return
      if (!photo) return retake('manualFailed')
      active = photo
      status.set({ hint: 'preparing', progress: null })
      await reader.guarded(reader.prepare(), LOAD_WATCHDOG_MS)
      if (!current()) return
      status.set({ hint: 'manual', progress: null })
      const { reading, hint } = await reader.guarded(
        readPhoto(photo, () => current() && pending),
      )
      if (!current()) return
      if (!reading) return retake(hint)
      if (!capture(reading)) retake('manualFailed')
    } catch {
      if (current()) retake('failed')
    } finally {
      pending = false
      if (photo) releaseCanvas(photo)
      if (current()) {
        busy = false
        active = null
      }
    }
  }

  function capture(reading: ParsedMrz): boolean {
    const result = resultOf(reading, options.today)
    if (result === null) return false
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
    if (active) releaseCanvas(active)
    active = null
    clearTimeout(timer)
    timer = undefined
    busy = false
    camera.close()
  }

  function fail(problem: CameraProblem | 'stopped'): void {
    close()
    options.onProblem(problem)
  }

  return {
    start: async (doc) => {
      await startScanner({ status, camera, close, fail }, doc)
      if (status.onCodeLineStep() && timer === undefined) preview()
    },
    close,
    shutter: () => {
      void shutter()
    },
    toggleTorch: () => {
      void camera.toggleTorch().then((torch) => {
        if (torch !== null) status.set({ torch })
      })
    },
  }
}
