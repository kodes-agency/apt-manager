import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { lookAtFrame, readBand } from './live'
import type { Band } from './locate'
import { recoverPassport } from './recover'
import type { ParsedMrz } from './types'

vi.mock('./live', () => ({ lookAtFrame: vi.fn(), readBand: vi.fn() }))
vi.mock('./restore', () => ({
  restorationKernel: vi.fn(),
  restoreImage: vi.fn(),
}))

const band: Band = {
  lineCount: 2,
  charHeight: 10,
  length: 405,
  height: 40,
  angle: 0,
  cx: 240,
  cy: 280,
  score: 1,
  pitch: 18,
}
const photo = { width: 480, height: 340 } as HTMLCanvasElement
const valid: ParsedMrz = {
  valid: true,
  format: 'TD3',
  fields: { lastName: 'SAMPLE', firstName: 'TEST' },
  documentNumber: '123456789',
  invalidFields: [],
  nameLineRepaired: false,
  nameMayBeTruncated: false,
  personalNumberCheckOk: true,
}
const canvases: { width: number; height: number }[] = []
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: vi.fn(),
          getImageData: vi.fn(),
          putImageData: vi.fn(),
        }),
      }
      canvases.push(canvas)
      return canvas
    },
  })
  vi.mocked(lookAtFrame).mockReturnValue({
    band,
    geometry: null,
    brightness: 125,
    glare: 0,
  })
  vi.mocked(readBand).mockResolvedValue({ reading: valid, sharpness: 0.03 })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true)
  canvases.length = 0
})

test('relocates short text and requires three complete matching reads', async () => {
  expect(
    await recoverPassport(photo, { ...band, length: 130 }, () => true, []),
  ).toEqual(valid)
  expect(readBand).toHaveBeenCalledTimes(3)
  expect(lookAtFrame).toHaveBeenCalledTimes(3)
})
test('restoration cannot override conflicting document numbers', async () => {
  expect(
    await recoverPassport(photo, band, () => true, [
      { ...valid, documentNumber: '987654321' },
    ]),
  ).toBeNull()
})
test('two matches followed by invalid or repaired results require a retake', async () => {
  const good = { reading: valid, sharpness: 0.03 }
  vi.mocked(readBand)
    .mockResolvedValueOnce(good)
    .mockResolvedValueOnce(good)
    .mockResolvedValueOnce({ ...good, reading: { ...valid, valid: false } })
    .mockResolvedValue({
      ...good,
      reading: { ...valid, nameLineRepaired: true },
    })
  expect(await recoverPassport(photo, band, () => true, [])).toBeNull()
})
test('cancellation during the third pass discards the result', async () => {
  expect(
    await recoverPassport(photo, band, () => canvases.length < 3, []),
  ).toBeNull()
  expect(readBand).toHaveBeenCalledTimes(3)
})

test('two restored names against two other names never settle a conflict', async () => {
  const other = {
    ...valid,
    fields: { ...valid.fields, firstName: 'DIFFERENT' },
  }
  const check = vi.mocked(readBand)
  for (const reading of [valid, other, valid, other])
    check.mockResolvedValueOnce({ reading, sharpness: 0.03 })
  check.mockResolvedValue({ reading: null, sharpness: 0.02 })
  expect(await recoverPassport(photo, band, () => true, [])).toBeNull()
})

test('recovery cannot start another OCR pass after its deadline', async () => {
  const time = vi
    .spyOn(performance, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(1)
    .mockReturnValue(4000)
  try {
    expect(await recoverPassport(photo, band, () => true, [])).toBeNull()
    expect(readBand).toHaveBeenCalledTimes(1)
  } finally {
    time.mockRestore()
  }
})

test('normal proportions preserve the original passes before trying a narrower strip', async () => {
  const read = vi.mocked(readBand)
  read.mockImplementation(async (_frame, _band, plan) => ({
    reading: plan.widthScale === 1 ? null : valid,
    sharpness: 0.03,
  }))
  expect(await recoverPassport(photo, band, () => true, [])).toEqual(valid)
  expect(read.mock.calls[0]?.[2].widthScale).toBe(1)
  expect(
    read.mock.calls.filter(([, , plan]) => (plan.widthScale ?? 1) < 1),
  ).toHaveLength(3)
})

test('wide cells start with tighter crops but still need three intact reads', async () => {
  const wide = { ...band, charHeight: 8.5 }
  expect(await recoverPassport(photo, wide, () => true, [])).toEqual(valid)
  const calls = vi.mocked(readBand).mock.calls
  expect(calls).toHaveLength(3)
  expect(calls[0]?.[2].widthScale).toBeLessThan(1)
  expect(calls[0]?.[1].height).toBeLessThan(band.height)
})

test('a document number conflict in the extra crops blocks a suggestion', async () => {
  const read = vi.mocked(readBand)
  let narrower = 0
  read.mockImplementation(async (_frame, _band, plan) => {
    if (plan.widthScale === 1) return { reading: null, sharpness: 0.03 }
    narrower++
    return {
      reading:
        narrower === 2 ? { ...valid, documentNumber: '987654321' } : valid,
      sharpness: 0.03,
    }
  })
  expect(await recoverPassport(photo, band, () => true, [])).toBeNull()
  expect(narrower).toBe(2)
})
