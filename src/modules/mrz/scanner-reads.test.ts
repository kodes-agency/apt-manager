import { expect, test, vi } from 'vitest'
import { lookAtFrame, readBand } from './live'
import { readMrz } from './reader'
import { readPhoto } from './scanner-reads'
import type { ParsedMrz } from './types'

vi.mock('./reader', () => ({ readMrz: vi.fn() }))
vi.mock('./live', () => ({
  lookAtFrame: vi.fn(() => ({
    band: { lineCount: 2, charHeight: 18 },
    geometry: { clipped: false, fill: 0.8, tiltDeg: 0 },
    glare: 0,
    brightness: 160,
  })),
  verificationCrops: () => [{}, {}, {}, {}],
  readBand: vi.fn(),
}))

const photo = {} as HTMLCanvasElement
const initial: ParsedMrz = {
  valid: true,
  format: 'TD3',
  fields: { lastName: 'SAMPLE', firstName: 'TEST' },
  documentNumber: '123456789',
  invalidFields: [],
  nameLineRepaired: false,
  nameMayBeTruncated: false,
  personalNumberCheckOk: true,
}

test('even tall blurry text needs corroboration before suggesting a name', async () => {
  vi.mocked(readMrz).mockResolvedValue(initial)
  vi.mocked(readBand).mockResolvedValue({ reading: null, sharpness: 0.015 })
  expect(await readPhoto(photo, () => true)).toEqual({
    reading: null,
    hint: 'focus',
  })
})

test('conflicting intact name readings require a retake', async () => {
  vi.mocked(readMrz).mockResolvedValue(initial)
  vi.mocked(readBand).mockResolvedValue({
    reading: { ...initial, fields: { ...initial.fields, firstName: 'REST' } },
    sharpness: 0.03,
  })
  expect((await readPhoto(photo, () => true)).reading).toBeNull()
})

test('two matching readings of the same photo produce a suggestion', async () => {
  vi.mocked(readMrz).mockResolvedValue(initial)
  vi.mocked(readBand).mockResolvedValue({ reading: initial, sharpness: 0.03 })
  expect((await readPhoto(photo, () => true)).reading).toEqual(initial)
})

test('a disputed first reading can be corrected without another exposure', async () => {
  vi.mocked(readMrz).mockResolvedValue({
    ...initial,
    fields: { ...initial.fields, lastName: 'SAMPIE' },
  })
  const verify = vi
    .mocked(readBand)
    .mockClear()
    .mockResolvedValue({ reading: initial, sharpness: 0.016 })
  expect((await readPhoto(photo, () => true)).reading).toEqual(initial)
  expect(verify).toHaveBeenCalledTimes(3)
})

test('expiring the extra pass budget never breaks a tie', async () => {
  vi.mocked(readMrz).mockResolvedValue(initial)
  const verify = vi
    .mocked(readBand)
    .mockClear()
    .mockResolvedValue({
      reading: {
        ...initial,
        fields: { ...initial.fields, lastName: 'SAMPIE' },
      },
      sharpness: 0.016,
    })
  const time = vi
    .spyOn(performance, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValue(4000)
  try {
    expect((await readPhoto(photo, () => true)).reading).toBeNull()
    expect(verify).toHaveBeenCalledTimes(2)
  } finally {
    time.mockRestore()
  }
})

test('tiny blurred passport text cannot collect extra votes for a repeated error', async () => {
  const look = lookAtFrame(photo)
  vi.mocked(lookAtFrame).mockReturnValueOnce({
    ...look,
    band: look.band && { ...look.band, charHeight: 10.6 },
  })
  vi.mocked(readMrz).mockResolvedValue(null)
  const verify = vi
    .mocked(readBand)
    .mockClear()
    .mockResolvedValueOnce({ reading: null, sharpness: 0.0167 })
    .mockResolvedValue({ reading: initial, sharpness: 0.0167 })
  expect(await readPhoto(photo, () => true)).toEqual({
    reading: null,
    hint: 'focus',
  })
  expect(verify).toHaveBeenCalledTimes(2)
})

test('a failed distant passport photo prompts a closer retake', async () => {
  const look = lookAtFrame(photo)
  vi.mocked(lookAtFrame).mockReturnValueOnce({
    ...look,
    band: look.band && { ...look.band, charHeight: 6.8, length: 289 },
    geometry: { clipped: false, fill: 289 / 400, tiltDeg: 0 },
  })
  vi.mocked(readMrz).mockResolvedValue(null)
  vi.mocked(readBand).mockResolvedValue({ reading: null, sharpness: 0.03 })
  expect(await readPhoto(photo, () => true)).toEqual({
    reading: null,
    hint: 'pageCloser',
  })
})
