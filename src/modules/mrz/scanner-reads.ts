// The live scanner's two ways of reading the code lines: the loop that reads frame after frame until the readings
// agree, and the "take the photo now" button's full read of one frame. The scanner (live-scanner.ts) owns the camera
// and the state, and hands these the steps they need. Browser-only.
import { isReadable, mrzHint } from './guide'
import { copyCanvas, releaseCanvas } from './image'
import { VOTE_CHAR_HEIGHTS, lookAtFrame, readBand } from './live'
import { addReading, nameDecision } from './name-votes'
import { readMrz } from './reader'
import { LOAD_WATCHDOG_MS, TimeoutError } from './scanner-reader'
import type { ScannerReader } from './scanner-reader'
import type { ScannerState } from './scanner-state'
import type { ParsedMrz } from './types'

const IDLE_MS = 120
// After this long without a capture, the "take the photo now" button shows.
const SHUTTER_AFTER_MS = 8000
const MANUAL_FAILED_MS = 1500

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
const now = () => performance.now()

/** What the reads need from the scanner. */
export interface ReadSteps {
  readonly reader: ScannerReader
  readonly grabFrame: () => HTMLCanvasElement | null
  readonly setState: (changes: Partial<ScannerState>) => void
  /**
   * Keep the reading: the camera goes off, and the result goes to the form. False, with nothing changed, when the
   * reading cannot be turned into a result: the caller treats it as an unreadable one and keeps scanning.
   */
  readonly capture: (reading: ParsedMrz, nameAgreed: boolean) => boolean
}

export type Loop = (isCurrent: () => boolean) => Promise<void>

export interface LoopRunner {
  /** Run a loop until the next stop() or start(); a failure calls `onFail`. */
  readonly start: (loop: Loop) => void
  readonly stop: () => void
}

export function createLoopRunner(onFail: () => void): LoopRunner {
  // Bumped by every loop start and stop: a loop checks it to know it is still the current one.
  let loopId = 0
  return {
    start: (loop) => {
      loopId += 1
      const id = loopId
      const isCurrent = () => id === loopId
      loop(isCurrent).catch(() => {
        if (isCurrent()) onFail()
      })
    },
    stop: () => {
      loopId += 1
    },
  }
}

/**
 * Read the code lines frame after frame. Readings whose check digits pass are kept until they agree on the name
 * (no check digit covers it, see name-votes.ts); the reads in between take turns between VOTE_CHAR_HEIGHTS.
 */
export async function codeLineLoop(
  { reader, grabFrame, setState, capture }: ReadSteps,
  isCurrent: () => boolean,
): Promise<void> {
  await reader.guarded(reader.prepare(), LOAD_WATCHDOG_MS)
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
      const reading = await reader.guarded(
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

/** What the shutter needs besides the read steps. */
export interface ShutterSteps {
  /** The same scanner session, still on a code-line step. */
  readonly stillHere: () => boolean
  readonly stopLoop: () => void
  readonly restartLoop: () => void
}

/** The "take the photo now" button: the full read of a copy of the current frame. */
export async function manualCapture(
  { reader, grabFrame, setState, capture }: ReadSteps,
  { stillHere, stopLoop, restartLoop }: ShutterSteps,
): Promise<void> {
  const grabbed = grabFrame()
  if (grabbed === null || !stillHere()) return
  const frame = copyCanvas(grabbed)
  stopLoop()
  setState({ hint: 'manual', canShutter: false, canRetry: false })
  try {
    const best = await reader.guarded(readMrz(frame))
    // The read has finished with the copy. (Not after a timeout: a hung read may still be using it.)
    releaseCanvas(frame)
    if (!stillHere()) return
    if (best?.valid && capture(best, false)) return
    setState({ hint: 'manualFailed' })
    await sleep(MANUAL_FAILED_MS)
    if (stillHere()) restartLoop()
  } catch (error) {
    if (!(error instanceof TimeoutError)) releaseCanvas(frame)
    if (!stillHere()) return
    setState({ hint: 'failed', canRetry: true })
  }
}
