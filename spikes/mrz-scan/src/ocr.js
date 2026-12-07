// Lazy, self-hosted tesseract.js worker with the MRZ model: it reads the code lines and nothing else. Nothing leaves
// the device. Jobs run one at a time, so a reset after a hung read drops everything queued behind it.

const MRZ_WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
// Init-only settings: no dictionaries (the code lines are not words).
const INIT_CONFIG = Object.freeze({ load_system_dawg: '0', load_freq_dawg: '0' })
const ignore = () => {}

/** @typedef {{ worker: import('tesseract.js').Worker }} Engine */

/** @type {Promise<Engine> | null} */
let enginePromise = null
/** @type {Engine | null} the engine enginePromise resolved to */
let currentEngine = null
// Bumped by resetOcr(): a worker whose loading finishes after a reset is not the current one, and is closed.
let generation = 0
let queue = Promise.resolve()
// Loading progress goes to the handler given when the worker was created (the page's status line or hint).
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
    progress = onProgress
    const created = generation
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
      if (created !== generation) {
        worker.terminate().catch(ignore)
        throw new Error('OCR worker reset while loading')
      }
      const engine = Object.freeze({ worker })
      currentEngine = engine
      return engine
    })().catch((error) => {
      if (created === generation) enginePromise = null
      throw error
    })
  }
  return enginePromise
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
    const { data } = await engine.worker.recognize(canvas)
    return data.text
  })
}

/**
 * Throw away the worker and any queued jobs, for a read that never finished (a worker the browser killed):
 * tesseract.js rejects nothing that is pending when its worker dies, so the job queue would wait forever. The next
 * read starts a fresh worker.
 */
export function resetOcr() {
  const engine = currentEngine
  generation += 1
  queue = Promise.resolve()
  enginePromise = null
  currentEngine = null
  if (engine) engine.worker.terminate().catch(ignore)
}
