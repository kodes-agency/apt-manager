import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Icon } from '#/ui'
import { ownerPhotoUrl, uploadPhoto } from './photo-upload'

interface PhotoPickerProps {
  readonly guideId: string
  readonly mediaId: string | null
  readonly step?: number
  readonly disabled: boolean
  readonly onBusy: (busy: boolean) => void
  readonly onChange: (id: string | null) => void
}

export function PhotoPicker({
  guideId,
  mediaId,
  step,
  disabled,
  onBusy,
  onChange,
}: PhotoPickerProps) {
  const input = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  // While a photo uploads the owner can keep writing. Patch the latest step,
  // never the snapshot from when the file was picked.
  const latest = useRef(onChange)
  useLayoutEffect(() => {
    latest.current = onChange
  }, [onChange])
  const [phase, setPhase] = useState('')
  const [issue, setIssue] = useState('')
  const [last, setLast] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [broken, setBroken] = useState(false)
  const subject = step ? ' for step ' + step : ''
  const pick = () => input.current?.click()
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )

  async function upload(file?: File) {
    if (!file || active.current || disabled) return
    const controller = new AbortController()
    active.current = controller
    onBusy(true)
    setIssue('')
    setPhase('Preparing photo…')
    const timer = setTimeout(() => controller.abort(), 45000)
    try {
      const result = await uploadPhoto(guideId, file, controller.signal, () =>
        setPhase('Uploading photo…'),
      )
      if (controller.signal.aborted)
        setIssue('Upload took too long. Try again.')
      else if ('error' in result) setIssue(result.error)
      else {
        setBroken(false)
        setLast(null)
        latest.current(result.id)
      }
    } finally {
      clearTimeout(timer)
      active.current = null
      onBusy(false)
      setPhase('')
    }
  }

  return (
    <div
      className="guides-picker"
      data-dragging={dragging}
      onDragOver={(event) => {
        event.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (event.dataTransfer.files.length > 1)
          setIssue('Choose one photo at a time.')
        else void upload(event.dataTransfer.files[0])
      }}
    >
      <input
        ref={input}
        hidden
        type="file"
        aria-label={'Choose photo' + subject}
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif"
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          void upload(file)
        }}
      />
      {mediaId ? (
        <div className="guides-picker__preview">
          {broken ? (
            <Button
              onClick={() => setBroken(false)}
              variant="quiet"
              icon="refresh"
            >
              Reload photo
            </Button>
          ) : (
            <img
              alt={'Selected photo' + subject}
              src={ownerPhotoUrl(guideId, mediaId)}
              onError={() => setBroken(true)}
            />
          )}
          <div className="guides-picker__actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={pick}
              icon="photo"
              disabled={disabled}
              aria-label={'Replace photo' + subject}
            >
              Replace
            </Button>
            <Button
              variant="quiet"
              size="sm"
              disabled={disabled}
              aria-label={'Remove photo' + subject}
              onClick={() => {
                setLast(mediaId)
                setIssue('')
                onChange(null)
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="guides-picker__choose"
          disabled={disabled}
          data-inline={!!step}
          aria-label={step ? 'Add photo' + subject : undefined}
          onClick={pick}
        >
          <Icon name="photo" />
          <span>{step ? 'Add photo' : 'Choose a photo'}</span>
          {!step ? <small>Camera, photo library or drag and drop</small> : null}
        </button>
      )}
      {!mediaId && last ? (
        <Button
          variant="quiet"
          size="sm"
          disabled={disabled}
          onClick={() => {
            setIssue('')
            onChange(last)
            setLast(null)
          }}
        >
          Undo removal
        </Button>
      ) : null}
      <span className="guides-picker__status" role="status">
        {phase}
      </span>
      {issue ? (
        <p className="guides-form-error" role="alert">
          {issue}
          {mediaId ? ' Your previous photo is still selected.' : ''}
        </p>
      ) : null}
    </div>
  )
}
