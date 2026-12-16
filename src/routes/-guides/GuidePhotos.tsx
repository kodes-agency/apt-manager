import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { GuideBlockContent } from '#/modules/guides'
import { Button, Icon, useLocale, useT } from '#/ui'
import { guideMessages } from './guide-messages'
import { localText } from './local-text'
import type { GuideText } from './local-text'

interface Picture {
  readonly key: string
  readonly src: string
  readonly description: GuideText
  readonly step: number | null
}

export function guidePictures(
  blocks: readonly { id: string; block: GuideBlockContent }[],
  photoUrl: (id: string) => string,
): Picture[] {
  return blocks.flatMap<Picture>(({ id, block }) => {
    if (block.type === 'photo')
      return [
        {
          key: id,
          src: photoUrl(block.content.mediaId),
          description: block.content.caption,
          step: null,
        },
      ]
    if (block.type !== 'steps') return []
    return block.content.steps.flatMap((step, i) =>
      step.mediaId
        ? [
            {
              key: id + '-' + i,
              src: photoUrl(step.mediaId),
              description: step.text,
              step: i + 1,
            },
          ]
        : [],
    )
  })
}

function Retry({ retry }: { readonly retry: () => void }) {
  const t = useT(guideMessages)
  return (
    <div className="guide-photo__retry">
      <span>{t('missingPhoto')}</span>
      <Button icon="refresh" variant="secondary" onClick={retry}>
        {t('retry')}
      </Button>
    </div>
  )
}

interface Props {
  readonly pictures: readonly Picture[]
  readonly index: number
}

export function InlinePhoto({
  pictures,
  index,
  open,
}: Props & { readonly open: (button: HTMLButtonElement) => void }) {
  const t = useT(guideMessages)
  const locale = useLocale()
  const [failed, setFailed] = useState(false)
  const picture = pictures[index]
  const label = localText(picture.description, locale)
  const count = { number: index + 1, total: pictures.length }
  return (
    <figure className="guide-photo">
      {failed ? (
        <Retry retry={() => setFailed(false)} />
      ) : (
        <button
          type="button"
          className="guide-photo__open"
          aria-label={t('openPhoto', count)}
          onClick={(event) => open(event.currentTarget)}
        >
          <img
            alt={label.text || t('photo', count)}
            lang={label.text ? label.lang : locale}
            src={picture.src}
            decoding="async"
            loading={index === 0 ? 'eager' : 'lazy'}
            onError={() => setFailed(true)}
          />
          <span className="guide-photo__expand">
            <Icon name="expand" />
          </span>
        </button>
      )}
      {!picture.step && label.text ? (
        <figcaption lang={label.lang}>{label.text}</figcaption>
      ) : null}
    </figure>
  )
}

interface ViewerProps extends Props {
  readonly select: (index: number | null) => void
}

function LargePhoto({
  picture,
  number,
  total,
  turn,
}: {
  readonly turn: (direction: 1 | -1) => void
  readonly picture: Picture
  readonly number: number
  readonly total: number
}) {
  const t = useT(guideMessages)
  const locale = useLocale()
  const [zoom, setZoom] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const el = canvas.current
    if (el) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
    }
  }, [zoom, loaded])
  const [failed, setFailed] = useState(false)
  const label = localText(picture.description, locale)
  const alt = label.text || t('photo', { number, total })
  return (
    <>
      {failed ? (
        <Retry retry={() => setFailed(false)} />
      ) : (
        <div
          className="guide-gallery__canvas"
          data-zoomed={zoom}
          ref={canvas}
          aria-busy={!loaded}
        >
          {!loaded ? (
            <span className="guide-gallery__loading" role="status">
              {t('loadingPhoto')}
            </span>
          ) : null}
          <button
            type="button"
            className="guide-gallery__zoom"
            onTouchStart={(event) => {
              const touch = event.touches[0]
              start.current =
                !zoom && total > 1 && event.touches.length === 1
                  ? { x: touch.clientX, y: touch.clientY }
                  : null
            }}
            onTouchEnd={(event) => {
              const origin = start.current
              start.current = null
              if (!origin) return
              const touch = event.changedTouches[0]
              const dx = touch.clientX - origin.x
              const dy = touch.clientY - origin.y
              if (Math.abs(dx) > Math.max(46, Math.abs(dy) * 1.5))
                turn(dx < 0 ? 1 : -1)
            }}
            aria-label={zoom ? t('fit') : t('zoom')}
            onClick={() => setZoom(!zoom)}
          >
            <img
              alt={alt}
              lang={label.text ? label.lang : locale}
              src={picture.src}
              onLoad={() => setLoaded(true)}
              onError={() => {
                setLoaded(false)
                setFailed(true)
              }}
            />
          </button>
        </div>
      )}
      <div className="guide-gallery__details">
        {label.text ? (
          <p>
            {picture.step ? (
              <strong>{t('stepLabel', { number: picture.step })} · </strong>
            ) : null}
            <span lang={label.lang}>{label.text}</span>
          </p>
        ) : null}
        {!failed ? (
          <button
            type="button"
            className="guide-gallery__size"
            onClick={() => setZoom(!zoom)}
          >
            <Icon name="expand" />
            {zoom ? t('fit') : t('zoom')}
          </button>
        ) : null}
      </div>
    </>
  )
}

/** One native modal per guide so focus returns to the photo used to open it. */
export function PhotoViewer({ pictures, index, select }: ViewerProps) {
  const t = useT(guideMessages)
  const ref = useRef<HTMLDialogElement>(null)
  const total = pictures.length
  const current = pictures[index]
  const label = t('photo', { number: index + 1, total })
  const show = (next: number) => select((next + total) % total)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      className="guide-gallery"
      ref={ref}
      aria-label={label}
      onClose={(event) => {
        if (!event.currentTarget.open) select(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') show(index + 1)
        if (event.key === 'ArrowLeft') show(index - 1)
      }}
    >
      <header className="guide-gallery__bar">
        <button
          type="button"
          className="guide-gallery__close"
          aria-label={t('closePhoto')}
          onClick={() => ref.current?.close()}
        >
          <Icon name="close" />
        </button>
        <span aria-live="polite">{label}</span>
        {total > 1 ? (
          <div>
            <button
              type="button"
              onClick={() => show(index - 1)}
              aria-label={t('previousPhoto')}
            >
              <Icon name="previous" />
            </button>
            <button
              type="button"
              onClick={() => show(index + 1)}
              aria-label={t('nextPhoto')}
            >
              <Icon name="next" />
            </button>
          </div>
        ) : null}
      </header>
      <LargePhoto
        turn={(direction) => show(index + direction)}
        key={current.key}
        picture={current}
        number={index + 1}
        total={total}
      />
    </dialog>
  )
}
