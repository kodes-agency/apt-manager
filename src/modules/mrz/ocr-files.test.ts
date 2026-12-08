// The self-hosted OCR files are exactly the pinned ones. They were copied from node_modules (tesseract.js 7.0.0,
// tesseract.js-core 7.0.0) and from the P0.3 spike (the MRZ model, spikes/mrz-scan/scripts/model-pins.mjs), never
// downloaded by the app. A new version means a new folder (ocr-files.ts) and new digests here.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { OCR_FILES, TESSERACT_VERSION } from './ocr-files'

const PUBLIC = new URL('../../../public', import.meta.url)
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const read = (path: string) =>
  readFileSync(new URL(`.${path}`, `${PUBLIC.href}/`))

const CORE_DIGESTS = {
  'tesseract-core-lstm.wasm.js':
    'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680',
  'tesseract-core-simd-lstm.wasm.js':
    'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38',
  'tesseract-core-relaxedsimd-lstm.wasm.js':
    '861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3',
}
const WORKER_DIGEST =
  '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d'
// DoubangoTelecom/tesseractMRZ at 1e7adfe, tessdata_fast/mrz.traineddata, before gzip (spike model-pins.mjs).
const MODEL_DIGEST =
  'ece2a54f125a73792f9cec74e6f8e62f6e5e00c7f19153ba865af689be5b5f01'

describe('the self-hosted OCR files', () => {
  test('match the pinned package versions', () => {
    const packageJson = JSON.parse(
      readFileSync(new URL('../package.json', `${PUBLIC.href}/`), 'utf8'),
    ) as { dependencies: Record<string, string> }
    expect(packageJson.dependencies['tesseract.js']).toBe(TESSERACT_VERSION)
    expect(packageJson.dependencies['tesseract.js-core']).toBe(
      TESSERACT_VERSION,
    )
  })

  test('the worker is the one of tesseract.js 7.0.0', () => {
    expect(sha256(read(OCR_FILES.workerPath))).toBe(WORKER_DIGEST)
  })

  test.each(Object.entries(CORE_DIGESTS))(
    'the core %s is the one of tesseract.js-core 7.0.0',
    (file, digest) => {
      expect(sha256(read(`${OCR_FILES.corePath}${file}`))).toBe(digest)
    },
  )

  test('the MRZ model unzips to the pinned traineddata', () => {
    const model = gunzipSync(read(`${OCR_FILES.langPath}/mrz.traineddata.gz`))
    expect(sha256(model)).toBe(MODEL_DIGEST)
  })
})
