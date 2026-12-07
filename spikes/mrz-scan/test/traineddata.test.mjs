import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TESSDATA, componentsOf, withoutComponents } from '../scripts/traineddata.mjs'

/** A .traineddata container: int32 entry count, int64 offset per entry (-1 = absent), then the entries. */
function container(entries) {
  const count = 24
  const header = Buffer.alloc(4 + 8 * count)
  header.writeInt32LE(count, 0)
  let offset = header.length
  const bodies = []
  for (let index = 0; index < count; index += 1) {
    const body = entries[index]
    header.writeBigInt64LE(BigInt(body ? offset : -1), 4 + 8 * index)
    if (body) {
      bodies.push(Buffer.from(body))
      offset += body.length
    }
  }
  return Buffer.concat([header, ...bodies])
}

const SAMPLE = container({
  [TESSDATA.lstm]: 'NETWORK',
  [TESSDATA.lstmPuncDawg]: 'PUNC',
  [TESSDATA.lstmSystemDawg]: 'A-LONG-WORD-LIST',
  [TESSDATA.lstmNumberDawg]: 'NUM',
  [TESSDATA.lstmUnicharset]: 'CHARS',
  [TESSDATA.lstmRecoder]: 'REC',
  [TESSDATA.version]: '4.00.00alpha:eng',
})

test('componentsOf lists the entries of a traineddata container', () => {
  const parts = componentsOf(SAMPLE)
  assert.equal(parts.get(TESSDATA.lstm).toString(), 'NETWORK')
  assert.equal(parts.get(TESSDATA.lstmSystemDawg).toString(), 'A-LONG-WORD-LIST')
  assert.equal(parts.get(TESSDATA.version).toString(), '4.00.00alpha:eng')
  assert.equal(parts.has(TESSDATA.unicharset), false)
})

test('withoutComponents drops the named entries and keeps every other one byte for byte', () => {
  const dawgs = [TESSDATA.lstmPuncDawg, TESSDATA.lstmSystemDawg, TESSDATA.lstmNumberDawg]
  const stripped = withoutComponents(SAMPLE, dawgs)
  const parts = componentsOf(stripped)
  assert.deepEqual([...parts.keys()].sort((a, b) => a - b), [TESSDATA.lstm, TESSDATA.lstmUnicharset, TESSDATA.lstmRecoder, TESSDATA.version])
  assert.equal(parts.get(TESSDATA.lstm).toString(), 'NETWORK')
  assert.equal(parts.get(TESSDATA.lstmRecoder).toString(), 'REC')
  assert.equal(stripped.length, SAMPLE.length - 'PUNCA-LONG-WORD-LISTNUM'.length)
})

test('withoutComponents leaves its input unchanged', () => {
  const before = Buffer.from(SAMPLE)
  withoutComponents(SAMPLE, [TESSDATA.lstmSystemDawg])
  assert.ok(before.equals(SAMPLE))
})

test('componentsOf rejects data that is not a traineddata container', () => {
  assert.throws(() => componentsOf(Buffer.from('not a model')), /traineddata/)
})
