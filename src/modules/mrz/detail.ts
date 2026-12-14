import { withHardStop } from './hard-stop'
import { releaseCanvas } from './image'

export type DetailFrame = (
  current: () => boolean,
) => Promise<HTMLCanvasElement | null>

/** The guide crop from the instant of the tap is the fallback on video-only
 * cameras. Take ownership of both canvases and discard any late still. */
export async function takePhoto(
  snapshot: HTMLCanvasElement,
  take: DetailFrame,
  current: () => boolean,
): Promise<HTMLCanvasElement | null> {
  let waiting = true
  const wanted = () => waiting && current()
  const still = await withHardStop(
    take(wanted).then((frame) => {
      if (frame && !wanted()) {
        releaseCanvas(frame)
        return null
      }
      return frame
    }),
    2500,
    null,
  )
  waiting = false
  if (still || !current()) releaseCanvas(snapshot)
  if (!current()) {
    if (still) releaseCanvas(still)
    return null
  }
  return still ?? snapshot
}
