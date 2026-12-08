// A labelled text input. Every native input attribute passes through (name, type, autoComplete, inputMode,
// defaultValue, value, onChange, pattern, required...).
import type { InputHTMLAttributes } from 'react'
import { cx } from '../class-names'
import { FieldError, FieldHint, RequiredMark, useFieldIds } from './field-parts'
import type { FieldText } from './field-parts'

/** How wide the box is: `full` for names and addresses, `short` for dates, `code` for one-time codes. */
export type FieldWidth = 'full' | 'short' | 'code'

export interface TextFieldProps
  extends
    FieldText,
    Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'children'> {
  readonly width?: FieldWidth
}

export function TextField({
  label,
  hint,
  error,
  width = 'full',
  id,
  required,
  type = 'text',
  ...input
}: TextFieldProps) {
  const ids = useFieldIds({ hint, error }, id)
  return (
    <div className="ui-field" data-invalid={error ? true : undefined}>
      <label className="ui-field__label" htmlFor={ids.controlId}>
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      <FieldHint id={ids.hintId}>{hint}</FieldHint>
      <FieldError id={ids.errorId}>{error}</FieldError>
      <input
        {...input}
        id={ids.controlId}
        type={type}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        className={cx('ui-input', `ui-input--${width}`)}
      />
    </div>
  )
}

export type DateFieldProps = Omit<TextFieldProps, 'type' | 'width'>

/** A date with the phone's own date picker. The value is 'YYYY-MM-DD'. */
export function DateField(props: DateFieldProps) {
  return <TextField {...props} type="date" width="short" />
}
