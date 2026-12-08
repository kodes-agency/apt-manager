// The rear camera inside the page (getUserMedia): start it, copy the area under the guide frame, switch the torch,
// stop it. Frames are only drawn into canvases in memory: nothing is recorded, kept or uploaded. Browser-only.
import type { Rect, Size } from './guide'

// The highest resolution the camera offers, up to 4K: phones that cannot focus close (recent iPhone Pro main cameras)
// leave the card small in the frame, and the extra pixels keep its print readable.
const VIDEO_CONSTRAINTS: MediaTrackConstraints = Object.freeze({
  facingMode: { ideal: 'environment' },
  width: { ideal: 3840 },
  height: { ideal: 2160 },
})

// A video that has not reported its size by then will not start.
const VIDEO_READY_MS = 8000
const VIDEO_POLL_MS = 50

export interface Camera {
  readonly stream: MediaStream
  readonly track: MediaStreamTrack
  readonly hasTorch: boolean
  readonly size: Size
}

/** Why the camera could not start. 'insecure' and 'unsupported' are known before asking (cameraUnavailable). */
export type CameraProblem =
  'denied' | 'missing' | 'insecure' | 'unsupported' | 'busy' | 'error'

// Browsers type the torch and focus mode only partly; these are the parts read here.
interface TorchCapabilities {
  readonly torch?: boolean
  readonly focusMode?: readonly string[]
}

/** An error with a name of our own, for failures after getUserMedia succeeded. */
function namedError(name: string, message: string): Error {
  const error = new Error(message)
  error.name = name
  return error
}

/**
 * Why the camera could not start, from the error. Only getUserMedia's own refusal means the guest (or the browser)
 * blocked the camera; a video that will not play or never sizes is a plain error.
 */
export function cameraProblem(error: unknown): CameraProblem {
  const name =
    error !== null && typeof error === 'object' && 'name' in error
      ? String(error.name)
      : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'missing'
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy'
  return 'error'
}

/**
 * Why the live camera cannot be used here, or null when it can: it needs a secure page (https, or localhost), and a
 * browser that lets pages use the camera (some in-app browsers, such as those of social and booking apps, do not).
 */
export function cameraUnavailable(): 'insecure' | 'unsupported' | null {
  if (!window.isSecureContext) return 'insecure'
  // Not typed as optional, but missing where a page may not use the camera (insecure pages, some in-app browsers).
  const devices = navigator.mediaDevices as MediaDevices | undefined
  return typeof devices?.getUserMedia === 'function' ? null : 'unsupported'
}

/** Resolves once the video reports a size, rejects after VIDEO_READY_MS. */
function videoReady(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      if (video.videoWidth > 0) resolve()
      else if (Date.now() - started > VIDEO_READY_MS)
        reject(namedError('VideoTimeoutError', 'The video never started'))
      else setTimeout(check, VIDEO_POLL_MS)
    }
    check()
  })
}

function capabilitiesOf(track: MediaStreamTrack): TorchCapabilities {
  return typeof track.getCapabilities === 'function'
    ? (track.getCapabilities() as TorchCapabilities)
    : {}
}

/** Ask for continuous autofocus where the browser lets a page choose it (Chrome on Android); others ignore it. */
function preferContinuousFocus(track: MediaStreamTrack): void {
  const { focusMode } = capabilitiesOf(track)
  if (Array.isArray(focusMode) && focusMode.includes('continuous')) {
    track
      .applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      })
      .catch(() => undefined)
  }
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}

/**
 * Start the rear camera into `video`. Whatever goes wrong after the browser grants the camera, or when the start is
 * no longer wanted (the guest closed the scanner while waiting), the camera is switched off again before this
 * throws: only a returned Camera is left running.
 */
export async function startCamera(
  video: HTMLVideoElement,
  isWanted: () => boolean,
): Promise<Camera> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: VIDEO_CONSTRAINTS,
  })
  try {
    if (!isWanted())
      throw namedError('CancelledError', 'The scan was closed while starting')
    video.srcObject = stream
    await video.play().catch((error: unknown) => {
      throw namedError(
        'PlayError',
        error instanceof Error ? error.message : 'The video would not play',
      )
    })
    await videoReady(video)
    if (!isWanted())
      throw namedError('CancelledError', 'The scan was closed while starting')
  } catch (error) {
    stopTracks(stream)
    video.srcObject = null
    throw error
  }
  const track = stream.getVideoTracks().at(0)
  if (track === undefined) {
    stopTracks(stream)
    video.srcObject = null
    throw namedError('NotFoundError', 'The camera gave no video')
  }
  preferContinuousFocus(track)
  return {
    stream,
    track,
    hasTorch: capabilitiesOf(track).torch === true,
    size: { width: video.videoWidth, height: video.videoHeight },
  }
}

export function stopCamera(camera: Camera | null, video: HTMLVideoElement) {
  if (camera) stopTracks(camera.stream)
  video.srcObject = null
}

export function setTorch(camera: Camera, on: boolean): Promise<void> {
  return camera.track.applyConstraints({
    advanced: [{ torch: on } as MediaTrackConstraintSet],
  })
}

/**
 * Copy a region of the current video frame into `canvas` (reused frame after frame: a canvas per frame would pile up
 * faster than iOS Safari frees canvas memory). Anything that must outlive the next frame takes a copy (copyCanvas).
 */
export function grabRegion(
  video: HTMLVideoElement,
  region: Rect,
  canvas: HTMLCanvasElement,
): HTMLCanvasElement {
  const width = Math.max(1, region.width)
  const height = Math.max(1, region.height)
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  canvas
    .getContext('2d', { willReadFrequently: true })
    ?.drawImage(
      video,
      region.x,
      region.y,
      region.width,
      region.height,
      0,
      0,
      width,
      height,
    )
  return canvas
}
