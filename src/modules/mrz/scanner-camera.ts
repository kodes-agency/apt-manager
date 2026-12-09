// The live scanner's hold on the camera: the open camera, its torch, and the canvas the area under the guide is
// copied into for every frame (wiped when the camera closes). Browser-only.
import {
  cameraProblem,
  grabRegion,
  setTorch,
  startCamera,
  stopCamera,
} from './camera'
import type { Camera, CameraProblem } from './camera'
import { guideToVideo } from './guide'
import type { Size } from './guide'
import { releaseCanvas } from './image'

// Share of the guide's size added around it when copying the frame: a document held a little off still fits.
const GUIDE_MARGIN = 0.08

export interface GuideBox {
  /** The guide frame relative to the video element, in CSS pixels. */
  readonly guide: {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
  }
  /** The video element's size in CSS pixels (the video is drawn with object-fit: cover). */
  readonly viewport: Size
}

export interface ScannerCamera {
  /**
   * Start the camera. The camera when it runs; why it could not start; or null when the start was cancelled or is
   * no longer wanted (the guest closed the scanner meanwhile).
   */
  readonly open: (
    isWanted: () => boolean,
  ) => Promise<Camera | CameraProblem | null>
  readonly isOpen: () => boolean
  /** The area under the guide in the current video frame (in the shared frame canvas), or null before the video runs. */
  readonly grabFrame: () => HTMLCanvasElement | null
  /** Switch the torch: what the torch button shows now, or null with no camera open. */
  readonly toggleTorch: () => Promise<'on' | 'off' | 'none' | null>
  readonly close: () => void
}

export function createScannerCamera(
  video: HTMLVideoElement,
  guideBox: () => GuideBox | null,
): ScannerCamera {
  // The camera frame under the guide, redrawn for every frame and wiped when the scanner closes.
  const frameCanvas = document.createElement('canvas')
  let camera: Camera | null = null
  let torchOn = false

  async function open(isWanted: () => boolean) {
    try {
      camera = await startCamera(video, isWanted)
      return camera
    } catch (error) {
      if (
        !isWanted() ||
        (error instanceof Error && error.name === 'CancelledError')
      )
        return null
      return cameraProblem(error)
    }
  }

  function grabFrame(): HTMLCanvasElement | null {
    const box = guideBox()
    if (!video.videoWidth || box === null) return null
    const region = guideToVideo(
      box.guide,
      box.viewport,
      { width: video.videoWidth, height: video.videoHeight },
      GUIDE_MARGIN,
    )
    return region.width > 1 && region.height > 1
      ? grabRegion(video, region, frameCanvas)
      : null
  }

  async function toggleTorch() {
    if (!camera) return null
    try {
      await setTorch(camera, !torchOn)
      torchOn = !torchOn
      return torchOn ? 'on' : 'off'
    } catch {
      // A torch that will not switch is hidden rather than left showing a state it is not in.
      return 'none'
    }
  }

  function close(): void {
    stopCamera(camera, video)
    camera = null
    torchOn = false
    releaseCanvas(frameCanvas)
  }

  return { open, isOpen: () => camera !== null, grabFrame, toggleTorch, close }
}
