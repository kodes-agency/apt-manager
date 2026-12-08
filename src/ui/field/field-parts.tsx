// The parts every form field shares: ids, the label with its required marker, the hint and the error, and the
// aria-describedby that links them to the control.
import { useId } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '../icons'
import { useT } from '../locale'
import { uiMessages } from '../messages'

export interface FieldText {
  readonly label: ReactNode
  readonly hint?: ReactNode
  /** Shown under the label and announced with the control; also sets aria-invalid. */
  readonly error?: ReactNode
}

export interface FieldIds {
  readonly controlId: string
  readonly hintId: string | undefined
  readonly errorId: string | undefined
  readonly describedBy: string | undefined
}

export function useFieldIds(
  { hint, error }: Pick<FieldText, 'hint' | 'error'>,
  id?: string,
): FieldIds {
  const base = useId()
  const controlId = id ?? `${base}control`
  const hintId = hint ? `${base}hint` : undefined
  const errorId = error ? `${base}error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  return { controlId, hintId, errorId, describedBy }
}

/** "required": shown, but hidden from screen readers, which hear the control's own `required`. */
export function RequiredMark() {
  const t = useT(uiMessages)
  return (
    <span className="ui-field__required" aria-hidden="true">
      {t('required')}
    </span>
  )
}

export function FieldHint({
  id,
  children,
}: {
  readonly id: string | undefined
  readonly children: ReactNode
}) {
  if (!id || !children) return null
  return (
    <p id={id} className="ui-field__hint">
      {children}
    </p>
  )
}

export function FieldError({
  id,
  children,
}: {
  readonly id: string | undefined
  readonly children: ReactNode
}) {
  const t = useT(uiMessages)
  if (!id || !children) return null
  return (
    <p id={id} className="ui-field__error">
      <Icon name="danger" />
      <span>
        <span className="ui-visually-hidden">{t('errorPrefix')} </span>
        {children}
      </span>
    </p>
  )
}
