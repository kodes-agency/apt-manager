// The live scanner's reader: the OCR engine with its model, and the MRZ parser. It loads once (and again after a read
// hung), and every OCR read runs under a watchdog. Browser-only.
import { withHardStop } from './hard-stop'
import { prepareMrzParser } from './mrz-parser'
import { prepareOcr, resetOcr } from './ocr'
import type { OcrProgress } from './ocr'

// A single OCR read that takes longer than this has hung (a worker the browser killed, a stalled download).
const READ_WATCHDOG_MS = 20_000
// Loading the reader (about 2.8 MB the first time, then cached) that takes longer than this has stalled.
export const LOAD_WATCHDOG_MS = 60_000
const TIMED_OUT = Symbol('timed out')

export class TimeoutError extends Error {
  override name = 'TimeoutError'
}

export interface ScannerReader {
  /** True once both parts have loaded, until a read hangs. */
  readonly isReady: () => boolean
  /** Load both parts (a no-op for a part already loaded). */
  readonly prepare: () => Promise<void>
  /**
   * OCR work with a watchdog: work that hangs throws away the OCR worker and throws a TimeoutError (the loop fails
   * and Retry shows). After a timeout the hung work may still hold its canvas.
   */
  readonly guarded: <T>(work: Promise<T>, ms?: number) => Promise<T>
}

/** `onLoading` gets the loading progress (0-100) while the reader is not ready yet. */
export function createScannerReader(
  onLoading: (progress: number) => void,
): ScannerReader {
  let ready = false

  function showProgress({ status, progress }: OcrProgress): void {
    if (!ready && /load|initializ/i.test(status))
      onLoading(Math.round(progress * 100))
  }

  function prepare(): Promise<void> {
    return Promise.all([prepareOcr(showProgress), prepareMrzParser()]).then(
      () => {
        ready = true
      },
    )
  }

  async function guarded<T>(work: Promise<T>, ms = READ_WATCHDOG_MS) {
    const result = await withHardStop<T | typeof TIMED_OUT>(work, ms, TIMED_OUT)
    if (result === TIMED_OUT) {
      resetOcr()
      ready = false
      throw new TimeoutError('OCR timed out')
    }
    return result
  }

  return { isReady: () => ready, prepare, guarded }
}
