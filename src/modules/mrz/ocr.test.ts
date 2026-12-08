// The options the OCR worker is created with. tesseract.js is replaced by a fake: no worker, wasm or model loads.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { MRZ_MODEL_COMMIT, OCR_FILES } from './ocr-files'
import { prepareOcr, resetOcr } from './ocr'

const createWorker = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({
      setParameters: () => Promise.resolve(),
      terminate: () => Promise.resolve(),
    }),
  ),
)
vi.mock('tesseract.js', () => {
  const api = {
    createWorker,
    OEM: { LSTM_ONLY: 1 },
    PSM: { SINGLE_BLOCK: '6' },
  }
  // Bundled, the CommonJS API arrives on the default export (ocr.ts reads either).
  return { ...api, default: api }
})

afterEach(() => {
  resetOcr()
  createWorker.mockClear()
})

describe('the OCR worker', () => {
  test('loads every file from this origin and caches the model under its version (MR-4)', async () => {
    await prepareOcr(() => undefined)
    expect(createWorker).toHaveBeenCalledTimes(1)
    const options = (createWorker.mock.calls[0] as unknown[])[2]
    expect(options).toMatchObject({
      workerPath: OCR_FILES.workerPath,
      corePath: OCR_FILES.corePath,
      langPath: OCR_FILES.langPath,
      workerBlobURL: false,
      cacheMethod: 'write',
      // tesseract.js reads the IndexedDB cache before langPath, so a new model needs a new cache key.
      cachePath: `mrz-${MRZ_MODEL_COMMIT}`,
    })
  })
})
