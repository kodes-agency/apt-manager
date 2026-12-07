// Copies the self-hosted OCR runtime from node_modules and downloads the MRZ model for the code lines into public/ocr.
import fs from 'node:fs'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { MODEL_PINS } from './model-pins.mjs'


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

process.stdout.write('OCR assets ready\n')
