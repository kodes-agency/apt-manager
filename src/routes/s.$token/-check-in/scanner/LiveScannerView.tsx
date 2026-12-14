// The camera screen of the document scanner: a full-screen modal <dialog> with the live video, the guide frame shaped
// like the document, the hint line and the few buttons the guest may need. The scanning itself is in
// src/modules/mrz (live-scanner.ts); this only gives it the video and the guide's place, and shows its state.
// Leaving the page or the app closes the camera.
import { useEffect, useRef, useState } from 'react'
import { Icon, useT } from '#/ui'
import type {
  CameraProblem,
  FlowDocument,
  GuideBox,
  ScanResult,
  ScannerState,
  loadLiveScanner,
} from '#/modules/mrz'
import { DocumentGlyph } from './DocumentGlyph'
import { hintText } from './hint-text'
import { scannerMessages } from './messages'

export type ScannerModule = Awaited<ReturnType<typeof loadLiveScanner>>

export interface LiveScannerViewProps {
  readonly scanner: ScannerModule
  readonly doc: FlowDocument
  readonly today: string
  readonly onCaptured: (result: ScanResult) => void
  readonly onProblem: (problem: CameraProblem | 'stopped') => void
  readonly onClose: () => void
}

const START_STATE: ScannerState = {
  step: 'starting',
  doc: null,
  hint: 'starting',
  progress: null,
  guide: 'searching',
  canShutter: false,
  canRetry: false,
  torch: 'none',
}

function boxOf(
  video: HTMLVideoElement | null,
  guide: HTMLDivElement | null,
): GuideBox | null {
  if (video === null || guide === null) return null
  const outer = video.getBoundingClientRect()
  const inner = guide.getBoundingClientRect()
  return {
    guide: {
      left: inner.left - outer.left,
      top: inner.top - outer.top,
      width: inner.width,
      height: inner.height,
    },
    viewport: { width: outer.width, height: outer.height },
  }
}

export function LiveScannerView({
  scanner,
  doc,
  today,
  onCaptured,
  onProblem,
  onClose,
}: LiveScannerViewProps) {
  const t = useT(scannerMessages)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const guideRef = useRef<HTMLDivElement>(null)
  const controls = useRef<ReturnType<ScannerModule['createLiveScanner']>>(null)
  const [state, setState] = useState<ScannerState>(START_STATE)
  // The latest callbacks, so the scanner (made once) always calls the current ones.
  const callbacks = useRef({ onCaptured, onProblem, onClose })
  useEffect(() => {
    callbacks.current = { onCaptured, onProblem, onClose }
  }, [onCaptured, onProblem, onClose])

  useEffect(() => {
    const dialog = dialogRef.current
    const video = videoRef.current
    if (dialog === null || video === null) return undefined
    if (!dialog.open) dialog.showModal()
    const live = scanner.createLiveScanner({
      video,
      guideBox: () => boxOf(videoRef.current, guideRef.current),
      today,
      onState: setState,
      onCaptured: (result) => callbacks.current.onCaptured(result),
      onProblem: (problem) => callbacks.current.onProblem(problem),
    })
    controls.current = live
    void live.start(doc)
    // The camera goes off here, not only when React unmounts the view: iOS may freeze a hidden page before the next
    // render, and the camera light would stay on. close() is idempotent, so the cleanup's call is harmless.
    const leave = () => {
      live.close()
      callbacks.current.onClose()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave()
    }
    // Escape closes the native dialog itself; the page decides what that means.
    const onCancel = (event: Event) => {
      event.preventDefault()
      leave()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', leave)
    dialog.addEventListener('cancel', onCancel)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', leave)
      dialog.removeEventListener('cancel', onCancel)
      live.close()
      controls.current = null
      if (dialog.open) dialog.close()
    }
  }, [scanner, doc, today])

  const hint = hintText(t, state, doc)
  const canShoot = state.canShutter || state.canRetry
  const done = state.step === 'done'
  const rows = doc === 'passport' ? t('pageLines') : t('cardLines')
  return (
    <dialog
      ref={dialogRef}
      className="scan-camera"
      data-shape={doc === 'passport' ? 'page' : 'card'}
      aria-label={t('cameraTitle')}
      aria-describedby="scan-rows"
    >
      <video
        ref={videoRef}
        className="scan-camera__video"
        playsInline
        muted
        autoPlay
        aria-hidden="true"
      />
      <div
        ref={guideRef}
        className="scan-camera__guide"
        data-state={state.guide}
        aria-hidden="true"
      >
        <span className="scan-camera__corner scan-camera__corner--tl" />
        <span className="scan-camera__corner scan-camera__corner--tr" />
        <span className="scan-camera__corner scan-camera__corner--bl" />
        <span className="scan-camera__corner scan-camera__corner--br" />
        <span className="scan-camera__zone" />
        <span className="scan-camera__done">
          <Icon name="check" />
        </span>
      </div>
      <p className="scan-camera__rows" id="scan-rows">
        {rows}
      </p>
      <header className="scan-camera__top">
        <p className="scan-camera__step">
          <DocumentGlyph doc={doc} />
          <strong>{doc === 'passport' ? t('stepPage') : t('stepBack')}</strong>
        </p>
        <button
          type="button"
          className="scan-camera__icon-button"
          aria-label={t('closeCamera')}
          onClick={() => callbacks.current.onClose()}
        >
          <Icon name="close" />
        </button>
      </header>
      <p
        className="scan-camera__hint"
        data-tone={hint.tone}
        role="status"
        aria-live="polite"
      >
        {hint.text}
      </p>
      <footer className="scan-camera__bottom">
        {state.torch === 'none' || !canShoot ? null : (
          <button
            type="button"
            className="scan-camera__icon-button"
            aria-label={t('torch')}
            aria-pressed={state.torch === 'on'}
            onClick={() => controls.current?.toggleTorch()}
          >
            <svg viewBox="0 0 18 20" aria-hidden="true" focusable="false">
              <path d="M10 1 3 11h5l-1 8 8-11h-5l1-7Z" fill="currentColor" />
            </svg>
          </button>
        )}
        {!done && (
          <button
            type="button"
            className="scan-camera__shutter"
            aria-label={canShoot ? undefined : hint.text}
            aria-disabled={!canShoot}
            aria-busy={!canShoot}
            onClick={() => {
              if (canShoot) controls.current?.shutter()
            }}
          >
            <span className="scan-camera__disc" aria-hidden="true">
              {canShoot && (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                >
                  <path d="M3 6.5h4L9 4h6l2 2.5h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              )}
            </span>
            <span className="scan-camera__caption">
              {state.canRetry ? t('retry') : t('shutter')}
            </span>
          </button>
        )}
      </footer>
    </dialog>
  )
}
