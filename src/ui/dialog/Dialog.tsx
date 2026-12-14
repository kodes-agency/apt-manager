// A modal dialog on the native <dialog> element: showModal() makes the rest of the page inert (focus stays
// inside), Escape closes it, and focus goes back to what opened it. Controlled: the page owns `isOpen`.
import { useEffect, useId, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { cx } from '../class-names'
import { Icon } from '../icons'
import { useT } from '../locale'
import { uiMessages } from '../messages'

export interface DialogProps {
  readonly isOpen: boolean
  /** Called for Escape, the close button and a click outside. Set isOpen to false in it. */
  readonly onClose: () => void
  readonly title: ReactNode
  readonly description?: ReactNode
  /** Buttons at the bottom, the main one last. */
  readonly actions?: ReactNode
  readonly size?: 'sm' | 'md'
  /** Danger dialogs ("Revoke now") get a red top edge. */
  readonly tone?: 'default' | 'danger'
  readonly children?: ReactNode
}

export function Dialog({
  isOpen,
  onClose,
  title,
  description,
  actions,
  size = 'sm',
  tone = 'default',
  children,
}: DialogProps) {
  const t = useT(uiMessages)
  const ref = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (isOpen && !dialog.open) {
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      dialog.showModal()
    } else if (!isOpen && dialog.open) {
      dialog.close()
    }
  }, [isOpen])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const handleClose = () => {
      opener.current?.focus()
      opener.current = null
      onCloseRef.current()
    }
    dialog.addEventListener('close', handleClose)
    return () => dialog.removeEventListener('close', handleClose)
  }, [])

  // A click on the backdrop lands on the <dialog> itself, never on its content box.
  const handleClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) event.currentTarget.close()
  }

  return (
    // The backdrop click is a pointer shortcut only: Escape closes a native <dialog> from the keyboard, and the
    // close button is in the tab order.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      className={cx('ui-dialog', `ui-dialog--${size}`, `ui-dialog--${tone}`)}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClick={handleClick}
    >
      <div className="ui-dialog__box">
        <div className="ui-dialog__head">
          <h2 id={titleId} className="ui-heading ui-heading--md">
            {title}
          </h2>
          <button
            type="button"
            className="ui-dialog__close"
            aria-label={t('close')}
            onClick={() => ref.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {description ? (
          <p id={descriptionId} className="ui-dialog__description">
            {description}
          </p>
        ) : null}
        {children ? <div className="ui-dialog__body">{children}</div> : null}
        {actions ? <div className="ui-dialog__actions">{actions}</div> : null}
      </div>
    </dialog>
  )
}
