// Copies the self-hosted OCR runtime from node_modules and downloads the OCR models into public/ocr:
// the MRZ model for the code lines, Tesseract's fast English model for the printed date of issue, and its fast
// Bulgarian model for the Cyrillic names on the front of Bulgarian documents.
import fs from 'node:fs'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { MODEL_PINS } from './model-pins.mjs'
import { TESSDATA, withoutComponents } from './traineddata.mjs'

// The page reads dates and names, not words: the dictionaries (3.7 of the 4.1 MB English, 1.4 of the 1.7 MB
// Bulgarian) are never loaded, so they are not shipped.
const DICTIONARIES = [TESSDATA.lstmPuncDawg, TESSDATA.lstmSystemDawg, TESSDATA.lstmNumberDawg]

async function download(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex')

fs.mkdirSync('public/ocr/core', { recursive: true })
fs.mkdirSync('public/ocr/lang', { recursive: true })
for (const file of fs.readdirSync('node_modules/tesseract.js-core').filter((name) => name.endsWith('lstm.wasm.js'))) {
  fs.copyFileSync(`node_modules/tesseract.js-core/${file}`, `public/ocr/core/${file}`)
}
fs.copyFileSync('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js')
fs.copyFileSync('node_modules/tesseract.js/LICENSE.md', 'public/ocr/LICENSE-tesseract.js.md')

/** Download a pinned model and check it against its full sha256 before anything is written. */
async function pinnedDownload({ url, sha256: expected }) {
  const data = await download(url)
  const actual = sha256(data)
  if (actual !== expected) throw new Error(`Unexpected checksum ${actual} for ${url} (expected ${expected})`)
  return data
}

const model = await pinnedDownload(MODEL_PINS.mrz)
fs.writeFileSync('public/ocr/lang/mrz.traineddata.gz', zlib.gzipSync(model, { level: 9 }))
fs.writeFileSync('public/ocr/lang/LICENSE-mrz-traineddata.txt', (await download(MODEL_PINS.mrz.licenseUrl)).toString('utf8'))

const eng = await pinnedDownload(MODEL_PINS.eng)
fs.writeFileSync('public/ocr/lang/eng.traineddata.gz', zlib.gzipSync(withoutComponents(eng, DICTIONARIES), { level: 9 }))
fs.writeFileSync('public/ocr/lang/LICENSE-eng-traineddata.txt', (await download(MODEL_PINS.eng.licenseUrl)).toString('utf8'))

const bul = await pinnedDownload(MODEL_PINS.bul)
fs.writeFileSync('public/ocr/lang/bul.traineddata.gz', zlib.gzipSync(withoutComponents(bul, DICTIONARIES), { level: 9 }))
process.stdout.write('OCR assets ready\n')
