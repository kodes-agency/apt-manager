import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { MODEL_PINS } from '../scripts/model-pins.mjs'

const COMMIT_PINNED = /^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[0-9a-f]{40}\//

test('every downloaded OCR asset is pinned to a commit and a full sha256 digest', () => {
  assert.deepEqual(Object.keys(MODEL_PINS).sort(), ['bul', 'eng', 'mrz'])
  for (const [name, pin] of Object.entries(MODEL_PINS)) {
    assert.match(pin.url, COMMIT_PINNED, `${name} model url`)
    assert.match(pin.licenseUrl, COMMIT_PINNED, `${name} licence url`)
    assert.match(pin.sha256, /^[0-9a-f]{64}$/, `${name} digest`)
    assert.ok(Object.isFrozen(pin))
  }
  assert.ok(Object.isFrozen(MODEL_PINS))
})

test('the MRZ model is the Doubango tessdata_fast file with the reviewed digest', () => {
  assert.equal(MODEL_PINS.mrz.sha256, 'ece2a54f125a73792f9cec74e6f8e62f6e5e00c7f19153ba865af689be5b5f01')
  assert.match(MODEL_PINS.mrz.url, /\/DoubangoTelecom\/tesseractMRZ\/[0-9a-f]{40}\/tessdata_fast\/mrz\.traineddata$/)
})

test('the served MRZ model, once unzipped, is byte for byte the pinned download', { skip: !fs.existsSync('public/ocr/lang/mrz.traineddata.gz') && 'run scripts/prepare.mjs first' }, () => {
  const served = zlib.gunzipSync(fs.readFileSync('public/ocr/lang/mrz.traineddata.gz'))
  assert.equal(crypto.createHash('sha256').update(served).digest('hex'), MODEL_PINS.mrz.sha256)
})

test('the Bulgarian model (Cyrillic names on the front) is the tessdata_fast file at the same commit as English', () => {
  assert.equal(MODEL_PINS.bul.sha256, 'aebc9b0fcc8cfaf8a9f38a02bb7b85052bd850744696a2c11cf0081820e5b21e')
  assert.match(MODEL_PINS.bul.url, /\/tesseract-ocr\/tessdata_fast\/[0-9a-f]{40}\/bul\.traineddata$/)
  assert.equal(MODEL_PINS.bul.url.split('/')[5], MODEL_PINS.eng.url.split('/')[5])
})
