// Pure helpers for Tesseract .traineddata containers: an int32 entry count, one int64 start offset per entry
// (-1 when absent), then the entries back to back. Used to drop parts the page never uses before shipping a model.

/** Entry indices (tesseract/src/ccutil/tessdatamanager.h, TessdataType). */
export const TESSDATA = Object.freeze({
  unicharset: 1,
  lstm: 17,
  lstmPuncDawg: 18,
  lstmSystemDawg: 19,
  lstmNumberDawg: 20,
  lstmUnicharset: 21,
  lstmRecoder: 22,
  version: 23,
})
const MAX_ENTRIES = 64

/**
 * The entries of a traineddata container by index (views into `buffer`).
 * @param {Buffer} buffer
 * @returns {Map<number, Buffer>}
 */
export function componentsOf(buffer) {
  const count = buffer.length >= 4 ? buffer.readInt32LE(0) : -1
  const headerSize = 4 + 8 * count
  if (count < 1 || count > MAX_ENTRIES || headerSize > buffer.length) throw new Error('Not a traineddata container')
  const offsets = Array.from({ length: count }, (_, index) => Number(buffer.readBigInt64LE(4 + 8 * index)))
  if (offsets.some((offset) => offset !== -1 && (offset < headerSize || offset > buffer.length))) {
    throw new Error('Corrupt traineddata offsets')
  }
  return new Map(
    offsets.flatMap((offset, index) => {
      if (offset < 0) return []
      const end = offsets.slice(index + 1).find((next) => next >= 0) ?? buffer.length
      return [[index, buffer.subarray(offset, end)]]
    }),
  )
}

/**
 * A new container without the given entries; every other entry is copied unchanged.
 * @param {Buffer} buffer
 * @param {number[]} drop entry indices to leave out
 * @returns {Buffer}
 */
export function withoutComponents(buffer, drop) {
  const count = buffer.readInt32LE(0)
  const kept = [...componentsOf(buffer)].filter(([index]) => !drop.includes(index))
  const header = Buffer.alloc(4 + 8 * count)
  header.writeInt32LE(count, 0)
  for (let index = 0; index < count; index += 1) header.writeBigInt64LE(-1n, 4 + 8 * index)
  let offset = header.length
  for (const [index, body] of kept) {
    header.writeBigInt64LE(BigInt(offset), 4 + 8 * index)
    offset += body.length
  }
  return Buffer.concat([header, ...kept.map(([, body]) => body)])
}
