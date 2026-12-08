// Where the self-hosted OCR files live (public/ocr). Each folder carries its version, so the files can be cached for
// good (vite.config.ts sends them as immutable): a new version of tesseract.js or of the model is a new folder.
// ocr-files.test.ts checks the files are there and are exactly the pinned ones.

/** tesseract.js and tesseract.js-core, pinned to the same version in package.json. */
export const TESSERACT_VERSION = '7.0.0'
/** DoubangoTelecom/tesseractMRZ (BSD-3-Clause), the commit the model was taken from. */
export const MRZ_MODEL_COMMIT = '1e7adfe'

export const OCR_FILES = Object.freeze({
  /** The tesseract.js worker, started as a file (no blob: worker, so the page CSP keeps worker-src 'self'). */
  workerPath: `/ocr/tesseract-${TESSERACT_VERSION}/worker.min.js`,
  /** The worker picks the plain, SIMD or relaxed-SIMD LSTM-only core in this folder, whichever the phone runs. */
  corePath: `/ocr/tesseract-${TESSERACT_VERSION}/core/`,
  /** Holds mrz.traineddata.gz, the model that reads the code lines and nothing else. */
  langPath: `/ocr/mrz-${MRZ_MODEL_COMMIT}`,
})

/** The model's key in the phone's IndexedDB cache: a new model is a new key, so a returning phone fetches it. */
export const MRZ_MODEL_CACHE_PATH = `mrz-${MRZ_MODEL_COMMIT}`
