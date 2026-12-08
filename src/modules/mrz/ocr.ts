// The OCR engine: a lazily created tesseract.js worker with the MRZ model, loaded from this origin (ocr-files.ts).
// It reads the code lines and nothing else, and nothing leaves the phone. Jobs run one at a time, so a reset after a
// hung read drops everything queued behind it. Browser-only.
import { MRZ_MODEL_CACHE_PATH, OCR_FILES } from './ocr-files'

// A type query, not an import: tesseract.js may only be loaded with import() (pnpm lint:deps), so its types are read
// the same way.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
type Tesseract = typeof import('tesseract.js')
type OcrWorker = Awaited<ReturnType<Tesseract['createWorker']>>

export interface OcrProgress {
  readonly status: string
  readonly progress: number
}
export type OnOcrProgress = (progress: OcrProgress) => void

/** Characters that can appear in the code lines. */
const MRZ_WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
// Init-only settings: no dictionaries (the code lines are not words).
const INIT_CONFIG = Object.freeze({
  load_system_dawg: '0',
  load_freq_dawg: '0',
})
const ignore = (): void => undefined

let enginePromise: Promise<OcrWorker> | null = null
let currentWorker: OcrWorker | null = null
// Bumped by resetOcr(): a worker whose loading finishes after a reset is not the current one, and is closed.
let generation = 0
let queue: Promise<unknown> = Promise.resolve()
// Loading progress goes to the handler given when the worker was created.
let progressHandler: OnOcrProgress = ignore

/** Run OCR jobs one after another. */
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task)
  queue = run.catch(ignore)
  return run
}

async function createEngine(created: number): Promise<OcrWorker> {
  // tesseract.js is CommonJS; once bundled its API may arrive on the default export.
  const loaded = (await import('tesseract.js')) as Tesseract & {
    readonly default?: Tesseract
  }
  const { createWorker, OEM, PSM } = loaded.default ?? loaded
  const worker = await createWorker(
    'mrz',
    OEM.LSTM_ONLY,
    {
      ...OCR_FILES,
      workerBlobURL: false,
      gzip: true,
      // The model is kept in the phone's IndexedDB after the first scan, so a second guest does not download it.
      // tesseract.js reads that cache before langPath, so the key carries the model's version (MR-4).
      cacheMethod: 'write',
      cachePath: MRZ_MODEL_CACHE_PATH,
      logger: (message: { status: string; progress: number }) =>
        progressHandler({ status: message.status, progress: message.progress }),
    },
    INIT_CONFIG,
  )
  await worker.setParameters({
    tessedit_char_whitelist: MRZ_WHITELIST,
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
  })
  if (created !== generation) {
    worker.terminate().catch(ignore)
    throw new Error('OCR worker reset while loading')
  }
  currentWorker = worker
  return worker
}

function getEngine(onProgress: OnOcrProgress): Promise<OcrWorker> {
  if (enginePromise === null) {
    progressHandler = onProgress
    const created = generation
    enginePromise = createEngine(created).catch((error: unknown) => {
      if (created === generation) enginePromise = null
      throw error
    })
  }
  return enginePromise
}

/** Create (once) the OCR worker with the MRZ model; resolves when it is ready to read. */
export async function prepareOcr(onProgress: OnOcrProgress): Promise<void> {
  await getEngine(onProgress)
}

/** Read the code-line text of a prepared crop. */
export function recognize(canvas: HTMLCanvasElement): Promise<string> {
  return exclusive(async () => {
    const worker = await getEngine(ignore)
    const { data } = await worker.recognize(canvas)
    return data.text
  })
}

/**
 * Throw away the worker and any queued jobs, for a read that never finished (a worker the browser killed):
 * tesseract.js rejects nothing that is pending when its worker dies, so the queue would wait forever. The next read
 * starts a fresh worker.
 */
export function resetOcr(): void {
  const worker = currentWorker
  generation += 1
  queue = Promise.resolve()
  enginePromise = null
  currentWorker = null
  if (worker) worker.terminate().catch(ignore)
}
