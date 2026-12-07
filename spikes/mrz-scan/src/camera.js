// The rear camera inside the page (getUserMedia): start it, copy the area under the guide frame, switch the torch,
// stop it. Frames are only drawn into canvases in memory: nothing is recorded or uploaded. Browser-only.

// The highest resolution the camera offers, up to 4K: phones that cannot focus close (recent iPhone Pro main cameras)
// leave the card small in the frame, and the extra pixels keep its print readable.
const VIDEO_CONSTRAINTS = Object.freeze({
  facingMode: { ideal: 'environment' },
  width: { ideal: 3840 },
  height: { ideal: 2160 },
})

// A video that has not reported its size by then will not start.
const VIDEO_READY_MS = 8000

/**
 * @typedef {{ stream: MediaStream, track: MediaStreamTrack, hasTorch: boolean,
 *   size: { width: number, height: number } }} Camera
 * @typedef {'denied' | 'missing' | 'insecure' | 'unsupported' | 'busy' | 'error'} CameraProblem
 */

/** An error with a name of our own, for failures after getUserMedia succeeded. */
function namedError(name, message) {
  const error = new Error(message)
  error.name = name
  return error
}

/**
 * Why the camera could not start, from the error. Only getUserMedia's own refusal means the guest (or the browser)
 * blocked the camera; a video that will not play or never sizes is a plain error.
 */
export function cameraProblem(error) {
  const name = error && typeof error === 'object' ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing'
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy'
  return 'error'
}

/**
 * Why the live camera cannot be used here, or null when it can: it needs a secure page (https, or localhost), and a
 * browser that lets pages use the camera (some in-app browsers, such as those of social and booking apps, do not).
 * @returns {'insecure' | 'unsupported' | null}
 */
export function cameraUnavailable() {
  if (!window.isSecureContext) return 'insecure'
  return navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? null : 'unsupported'
}

/** Resolves once the video reports a size, rejects after VIDEO_READY_MS. */
function videoReady(video) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      if (video.videoWidth > 0) resolve()
      else if (Date.now() - started > VIDEO_READY_MS) reject(namedError('VideoTimeoutError', 'The video never started'))
      else setTimeout(check, 50)
    }
    check()
  })
}

/** Ask for continuous autofocus where the browser lets a page choose it (Chrome on Android); others ignore it. */
function preferContinuousFocus(track) {
  const capabilities = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
  if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
  }
}

/**
 * Start the rear camera into `video`. Whatever goes wrong after the browser grants the camera, or when the start is
 * no longer wanted (the guest closed the scanner while waiting), the camera is switched off again before this throws:
 * only a returned Camera is left running.
 * @param {HTMLVideoElement} video
 * @param {() => boolean} isWanted
 * @returns {Promise<Camera>}
 */
export async function startCamera(video, isWanted) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: VIDEO_CONSTRAINTS })
  try {
    if (!isWanted()) throw namedError('CancelledError', 'The scan was closed while the camera started')
    video.srcObject = stream
    await video.play().catch((error) => {
      throw namedError('PlayError', error instanceof Error ? error.message : 'The video would not play')
    })
    await videoReady(video)
    if (!isWanted()) throw namedError('CancelledError', 'The scan was closed while the camera started')
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop())
    video.srcObject = null
    throw error
  }
  const [track] = stream.getVideoTracks()
  preferContinuousFocus(track)
  const capabilities = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
  return { stream, track, hasTorch: Boolean(capabilities.torch), size: { width: video.videoWidth, height: video.videoHeight } }
}

/**
 * @param {Camera | null} camera
 * @param {HTMLVideoElement} video
 */
export function stopCamera(camera, video) {
  if (camera) camera.stream.getTracks().forEach((track) => track.stop())
  video.srcObject = null
}

/**
 * @param {Camera} camera
 * @param {boolean} on
 * @returns {Promise<void>}
 */
export function setTorch(camera, on) {
  return camera.track.applyConstraints({ advanced: [{ torch: on }] })
}

/**
 * Copy a region of the current video frame into `canvas` (reused frame after frame: a canvas per frame would pile up
 * faster than iOS Safari frees canvas memory). Anything that must outlive the next frame takes a copy (copyCanvas).
 * @param {HTMLVideoElement} video
 * @param {{ x: number, y: number, width: number, height: number }} region video pixels
 * @param {HTMLCanvasElement} canvas
 * @returns {HTMLCanvasElement} the same canvas
 */
export function grabRegion(video, region, canvas) {
  const width = Math.max(1, region.width)
  const height = Math.max(1, region.height)
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(video, region.x, region.y, region.width, region.height, 0, 0, width, height)
  return canvas
}
