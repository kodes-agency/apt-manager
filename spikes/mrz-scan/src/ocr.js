// Lazy, self-hosted tesseract.js worker. Nothing leaves the device.
// One worker serves three models: the MRZ model for the code lines and, only after they have read, Tesseract's fast
// English model for the printed date of issue (and the Latin front of a foreign card) or its fast Bulgarian model for
// the Cyrillic names on the front of a Bulgarian document. Switching reinitialises the same worker (a second worker
// would load and compile the 3.9 MB core again); jobs run one at a time so a switch never lands in the middle of a
// read. A switch to a text model that fails or stalls (its download) discards the worker so the next read starts
// afresh instead of waiting behind it.
import { findDateCandidates } from './issue-date.js'
import { withHardStop } from './issue-loop.js'
import { wordsOf } from './names.js'

const MRZ_WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
// Init-only settings: no dictionaries (the code lines and dates are not words).
const INIT_CONFIG = Object.freeze({ load_system_dawg: '0', load_freq_dawg: '0' })
const ignore = () => {}

/** @typedef {{ worker: import('tesseract.js').Worker, OEM: typeof import('tesseract.js').OEM, PSM: typeof import('tesseract.js').PSM }} Engine */

/** @type {Promise<Engine> | null} */
let enginePromise = null
/** @type {Engine | null} the engine enginePromise resolved to; a discarded engine's late callbacks change nothing */
let currentEngine = null
/**
 * @typedef {'mrz' | 'eng' | 'bul'} Model
 * @typedef {'SPARSE_TEXT' | 'SINGLE_BLOCK' | 'AUTO'} PageMode Tesseract page segmentation mode
 */

/** Model the current worker is initialised with, or null while unknown (a switch is under way). */
let activeModel = 'mrz'
let queue = Promise.resolve()
// Progress of the MRZ reads goes to the handler given when the worker was created (the page status line);
// the date-of-issue read reports nothing, so it never overwrites the finished MRZ status.
let mrzProgress = ignore
let progress = ignore

/** Run OCR jobs one after another. */
function exclusive(task) {
  const run = queue.then(task)
  queue = run.catch(ignore)
  return run
}

/** @returns {Promise<Engine>} */
function getEngine(onProgress) {
  if (!enginePromise) {
    mrzProgress = onProgress
    progress = onProgress
    enginePromise = (async () => {
      // tesseract.js is CommonJS; once bundled its API arrives on the default export
      const module = await import('tesseract.js')
      const { createWorker, OEM, PSM } = module.default ?? module
      const worker = await createWorker(
        'mrz',
        OEM.LSTM_ONLY,
        {
          workerPath: '/ocr/worker.min.js',
          corePath: '/ocr/core/',
          langPath: '/ocr/lang',
          workerBlobURL: false,
          gzip: true,
          cacheMethod: 'write',
          logger: (message) => progress({ status: message.status, progress: message.progress }),
        },
        INIT_CONFIG,
      )
      await worker.setParameters({ tessedit_char_whitelist: MRZ_WHITELIST, tessedit_pageseg_mode: PSM.SINGLE_BLOCK })
      const engine = Object.freeze({ worker, OEM, PSM })
      currentEngine = engine
      activeModel = 'mrz'
      return engine
    })().catch((error) => {
      enginePromise = null
      throw error
    })
  }
  return enginePromise
}

/**
 * Drop a worker whose model switch failed or stalled, so the next read builds a fresh one. tesseract.js 7.0.0 marks
 * a model as loaded before its download succeeds: the same worker would never fetch it again after one failed
 * download, and a stalled one would hold the job queue. Only the current engine's state is reset, so a discarded
 * worker's late failure cannot drop its successor.
 * @param {Engine} engine
 */
function discardEngine(engine) {
  if (engine === currentEngine) {
    enginePromise = null
    currentEngine = null
    activeModel = 'mrz'
  }
  return engine.worker.terminate().catch(ignore)
}

/**
 * Reinitialise the worker with `model` unless it already has it (the first switch to a text model downloads it). When
 * the switch fails the worker is discarded and the error passed on; the next read starts a new worker with the MRZ
 * model.
 * @param {Engine} engine
 * @param {Model} model
 */
async function useModel(engine, model) {
  if (activeModel === model) return
  const { worker, OEM, PSM } = engine
  activeModel = null
  try {
    await worker.reinitialize(model, OEM.LSTM_ONLY, INIT_CONFIG)
    if (model === 'mrz') {
      await worker.setParameters({ tessedit_char_whitelist: MRZ_WHITELIST, tessedit_pageseg_mode: PSM.SINGLE_BLOCK })
    }
  } catch (error) {
    await discardEngine(engine)
    throw error
  }
  if (engine === currentEngine) activeModel = model
}

/**
 * Create (once) the OCR worker with the MRZ model and an MRZ-only character whitelist.
 * @param {(progress: { status: string, progress: number }) => void} onProgress
 */
export async function getOcrWorker(onProgress) {
  return (await getEngine(onProgress)).worker
}

/**
 * Read MRZ text from a band crop.
 * @param {HTMLCanvasElement} canvas
 * @param {(progress: { status: string, progress: number }) => void} onProgress
 * @returns {Promise<string>}
 */
export function recognize(canvas, onProgress) {
  return exclusive(async () => {
    const engine = await getEngine(onProgress)
    progress = mrzProgress
    await useModel(engine, 'mrz')
    const { data } = await engine.worker.recognize(canvas)
    return data.text
  })
}

/**
 * Switch the worker to a text model (downloading it the first time), so the reads that follow are timed without the
 * model load. A switch that fails, or is not done within `timeoutMs` (a stalled download), discards the worker: the
 * job ends, and the next read, such as the next scan's MRZ, starts a fresh worker instead of waiting behind the
 * download.
 * @param {'eng' | 'bul'} model
 * @param {number} timeoutMs
 * @returns {Promise<'ready' | 'error' | 'timeout'>}
 */
export function prepareModel(model, timeoutMs) {
  return exclusive(async () => {
    const engine = await getEngine(ignore)
    progress = ignore
    const switched = useModel(engine, model).then(() => 'ready', () => 'error')
    const outcome = await withHardStop(switched, timeoutMs, 'timeout')
    if (outcome === 'timeout') await discardEngine(engine)
    return outcome
  }).catch(() => 'error')
}

/**
 * Switch to the English model for the date-of-issue read; see {@link prepareModel}.
 * @param {number} timeoutMs
 * @returns {Promise<'ready' | 'error' | 'timeout'>}
 */
export function prepareDateModel(timeoutMs) {
  return prepareModel('eng', timeoutMs)
}

/**
 * Read the printed text of a crop with the English model and keep only the calendar dates in it: the text itself
 * (which can include a home address) never leaves this function.
 * @param {HTMLCanvasElement} canvas
 * @param {PageMode} pageMode
 * @returns {Promise<ReadonlyArray<import('./issue-date.js').DateCandidate>>}
 */
export function readDates(canvas, pageMode) {
  return exclusive(async () => {
    const engine = await getEngine(ignore)
    progress = ignore
    await useModel(engine, 'eng')
    await engine.worker.setParameters({ tessedit_pageseg_mode: engine.PSM[pageMode] })
    const { data } = await engine.worker.recognize(canvas)
    return findDateCandidates(data.text)
  })
}

/**
 * Read the front of a document with a text model and return its words and dates, for matching against the MRZ. The
 * words stay in memory on this phone: the caller keeps only those that spell the MRZ names.
 * @param {HTMLCanvasElement} canvas
 * @param {'eng' | 'bul'} model
 * @param {PageMode} pageMode
 * @returns {Promise<{ words: string[], dates: ReadonlyArray<import('./issue-date.js').DateCandidate> }>}
 */
export function readWords(canvas, model, pageMode) {
  return exclusive(async () => {
    const engine = await getEngine(ignore)
    progress = ignore
    await useModel(engine, model)
    await engine.worker.setParameters({ tessedit_pageseg_mode: engine.PSM[pageMode] })
    const { data } = await engine.worker.recognize(canvas)
    return { words: wordsOf(data.text), dates: findDateCandidates(data.text) }
  })
}

/**
 * Throw away the worker and any queued jobs, for a read that never finished (a worker the browser killed, or a stalled
 * download): tesseract.js rejects nothing that is pending when its worker dies, so the job queue would wait forever.
 * The next read starts a fresh worker.
 */
export function resetOcr() {
  const engine = currentEngine
  queue = Promise.resolve()
  enginePromise = null
  currentEngine = null
  activeModel = 'mrz'
  if (engine) engine.worker.terminate().catch(ignore)
}

/**
 * Put the MRZ model back after a date-of-issue read, so the next scan starts at full speed. Failures are left for
 * the next MRZ read, which switches again before reading.
 * @returns {Promise<void>}
 */
export function restoreMrzModel() {
  if (!enginePromise) return Promise.resolve()
  return exclusive(async () => {
    progress = ignore
    await useModel(await enginePromise, 'mrz')
  }).catch(ignore)
}
