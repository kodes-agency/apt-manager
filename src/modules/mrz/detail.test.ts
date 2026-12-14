import { afterEach, expect, test, vi } from 'vitest'
import { captureDetail } from './camera'
import { takePhoto } from './detail'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('a late photo is discarded and cleared after cancellation', async () => {
  const frame = { width: 1600, height: 800 } as HTMLCanvasElement
  let active = true
  const result = await takePhoto(
    frame,
    async () => {
      active = false
      return frame
    },
    () => active,
  )
  expect(result).toBeNull()
  expect([frame.width, frame.height]).toEqual([0, 0])
})

const box = {
  guide: { left: 0, top: 0, width: 400, height: 300 },
  viewport: { width: 400, height: 300 },
}
const take = () =>
  captureDetail({} as MediaStreamTrack, box, 0, 800, () => true)

test('video-only cameras can decline the extra capture', async () => {
  vi.stubGlobal('ImageCapture', undefined)
  expect(await take()).toBeNull()
})

test('a still no larger than the preview is closed and skipped', async () => {
  const close = vi.fn()
  vi.stubGlobal(
    'ImageCapture',
    class {
      takePhoto() {
        return Promise.resolve(new Blob())
      }
    },
  )
  vi.stubGlobal('createImageBitmap', async () => ({
    width: 400,
    height: 300,
    close,
  }))
  expect(await take()).toBeNull()
  expect(close).toHaveBeenCalledOnce()
})

test('a larger still replaces the snapshot and wipes its pixels', async () => {
  const snapshot = { width: 640, height: 480 } as HTMLCanvasElement
  const still = { width: 1600, height: 1200 } as HTMLCanvasElement
  expect(
    await takePhoto(
      snapshot,
      async () => still,
      () => true,
    ),
  ).toBe(still)
  expect(snapshot.width).toBe(0)
  expect(still.width).toBe(1600)
})

test('a failed native capture preserves the exact tap-time snapshot', async () => {
  const snapshot = { width: 640, height: 480 } as HTMLCanvasElement
  expect(
    await takePhoto(
      snapshot,
      () => Promise.reject(new Error('unsupported')),
      () => true,
    ),
  ).toBe(snapshot)
  expect(snapshot.width).toBe(640)
})

test('requests the widest supported still without firing the flash', async () => {
  const shoot = vi.fn().mockResolvedValue(new Blob())
  vi.stubGlobal(
    'ImageCapture',
    class {
      getPhotoCapabilities() {
        return Promise.resolve({ imageWidth: { max: 4032 } })
      }
      takePhoto = shoot
    },
  )
  vi.stubGlobal('createImageBitmap', async () => ({
    width: 400,
    height: 300,
    close: vi.fn(),
  }))
  await take()
  expect(shoot).toHaveBeenCalledExactlyOnceWith({
    imageWidth: 4032,
    fillLightMode: 'off',
  })
})
